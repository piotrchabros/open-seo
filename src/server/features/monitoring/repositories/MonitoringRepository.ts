/* eslint-disable max-lines -- one repository object for monitoring profiles, schedules, runs, snapshots and health scores */
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  sql,
} from "drizzle-orm";
import { db } from "@/db";
import { executeInBatches } from "@/db/runBatch";
import { AppError } from "@/server/lib/errors";
import {
  metricSnapshots,
  monitoringHealthScores,
  monitorRuns,
  monitorSchedules,
  monitoredAssets,
  monitoringProfiles,
  projectResponsibleMembers,
  projects,
  thresholdRules,
} from "@/db/schema";
import type {
  MonitorRunStatus,
  MonitorType,
  SkipReason,
} from "@/types/schemas/monitoring";

// Monitoring configuration, runs and measurements. Every query is scoped by
// projectId except the scheduler's cross-project due list.

export type MonitoringProfile = typeof monitoringProfiles.$inferSelect;
export type MonitorSchedule = typeof monitorSchedules.$inferSelect;
export type MonitoredAsset = typeof monitoredAssets.$inferSelect;
type MetricSnapshotRow = typeof metricSnapshots.$inferSelect;

async function organizationIdForProject(projectId: string) {
  const [row] = await db
    .select({ organizationId: projects.organizationId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!row) throw new AppError("NOT_FOUND");
  return row.organizationId;
}

async function getProfile(projectId: string) {
  const [row] = await db
    .select()
    .from(monitoringProfiles)
    .where(eq(monitoringProfiles.projectId, projectId))
    .limit(1);
  return row ?? null;
}

async function upsertProfile(row: typeof monitoringProfiles.$inferInsert) {
  const { projectId: _projectId, createdAt: _createdAt, ...update } = row;
  await db
    .insert(monitoringProfiles)
    .values(row)
    .onConflictDoUpdate({ target: monitoringProfiles.projectId, set: update });
}

async function updateProfile(
  projectId: string,
  patch: Partial<typeof monitoringProfiles.$inferInsert>,
) {
  await db
    .update(monitoringProfiles)
    .set(patch)
    .where(eq(monitoringProfiles.projectId, projectId));
}

async function getSchedules(projectId: string) {
  return db
    .select()
    .from(monitorSchedules)
    .where(eq(monitorSchedules.projectId, projectId));
}

async function getSchedule(projectId: string, monitor: MonitorType) {
  const [row] = await db
    .select()
    .from(monitorSchedules)
    .where(
      and(
        eq(monitorSchedules.projectId, projectId),
        eq(monitorSchedules.monitor, monitor),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function upsertSchedule(row: typeof monitorSchedules.$inferInsert) {
  await db
    .insert(monitorSchedules)
    .values(row)
    .onConflictDoUpdate({
      target: [monitorSchedules.projectId, monitorSchedules.monitor],
      set: {
        enabled: row.enabled,
        frequency: row.frequency,
        ...(row.nextCheckAt !== undefined && { nextCheckAt: row.nextCheckAt }),
      },
    });
}

async function updateSchedule(
  projectId: string,
  id: string,
  patch: Partial<typeof monitorSchedules.$inferInsert>,
) {
  await db
    .update(monitorSchedules)
    .set(patch)
    .where(
      and(
        eq(monitorSchedules.id, id),
        eq(monitorSchedules.projectId, projectId),
      ),
    );
}

/** Due enabled schedules of enabled profiles on live projects, oldest first. */
async function getDueSchedules(now: string, limit: number) {
  return db
    .select({
      schedule: monitorSchedules,
      profile: monitoringProfiles,
      organizationId: projects.organizationId,
      domain: projects.domain,
    })
    .from(monitorSchedules)
    .innerJoin(
      monitoringProfiles,
      eq(monitoringProfiles.projectId, monitorSchedules.projectId),
    )
    .innerJoin(projects, eq(projects.id, monitorSchedules.projectId))
    .where(
      and(
        eq(monitorSchedules.enabled, true),
        eq(monitoringProfiles.enabled, true),
        isNull(projects.archivedAt),
        lte(monitorSchedules.nextCheckAt, now),
      ),
    )
    .orderBy(asc(monitorSchedules.nextCheckAt))
    .limit(limit);
}

/** Compare-and-set on next_check_at: true when this caller won the claim. */
async function claimSchedule(input: {
  id: string;
  projectId: string;
  expectedNextCheckAt: string;
  nextCheckAt: string;
}) {
  const claimed = await db
    .update(monitorSchedules)
    .set({ nextCheckAt: input.nextCheckAt })
    .where(
      and(
        eq(monitorSchedules.id, input.id),
        eq(monitorSchedules.projectId, input.projectId),
        eq(monitorSchedules.nextCheckAt, input.expectedNextCheckAt),
      ),
    )
    .returning({ id: monitorSchedules.id });
  return claimed.length > 0;
}

async function recordSkip(projectId: string, id: string, reason: SkipReason) {
  await updateSchedule(projectId, id, { lastSkipReason: reason });
}

async function getAssets(projectId: string) {
  return db
    .select()
    .from(monitoredAssets)
    .where(eq(monitoredAssets.projectId, projectId))
    .orderBy(asc(monitoredAssets.priority), asc(monitoredAssets.createdAt));
}

async function getResponsibleUserIds(projectId: string) {
  const rows = await db
    .select({ userId: projectResponsibleMembers.userId })
    .from(projectResponsibleMembers)
    .where(eq(projectResponsibleMembers.projectId, projectId))
    .orderBy(asc(projectResponsibleMembers.position));
  return rows.map((r) => r.userId);
}

async function getRules(projectId: string) {
  return db
    .select()
    .from(thresholdRules)
    .where(eq(thresholdRules.projectId, projectId));
}

async function getRule(projectId: string, ruleId: string) {
  const [row] = await db
    .select()
    .from(thresholdRules)
    .where(
      and(
        eq(thresholdRules.id, ruleId),
        eq(thresholdRules.projectId, projectId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function updateRule(
  projectId: string,
  ruleId: string,
  patch: Partial<typeof thresholdRules.$inferInsert>,
) {
  await db
    .update(thresholdRules)
    .set(patch)
    .where(
      and(
        eq(thresholdRules.id, ruleId),
        eq(thresholdRules.projectId, projectId),
      ),
    );
}

async function insertRun(row: typeof monitorRuns.$inferInsert) {
  await db.insert(monitorRuns).values(row);
}

async function getRun(runId: string) {
  const [row] = await db
    .select()
    .from(monitorRuns)
    .where(eq(monitorRuns.id, runId))
    .limit(1);
  return row ?? null;
}

/** Whether a run of this monitor started since `since` is still running. */
async function hasRunningRun(
  projectId: string,
  monitor: MonitorType,
  since: string,
) {
  const [row] = await db
    .select({ id: monitorRuns.id })
    .from(monitorRuns)
    .where(
      and(
        eq(monitorRuns.projectId, projectId),
        eq(monitorRuns.monitor, monitor),
        eq(monitorRuns.status, "running"),
        gte(monitorRuns.startedAt, since),
      ),
    )
    .limit(1);
  return !!row;
}

async function updateRun(
  projectId: string,
  runId: string,
  patch: Partial<typeof monitorRuns.$inferInsert> & {
    status?: MonitorRunStatus;
  },
) {
  await db
    .update(monitorRuns)
    .set(patch)
    .where(
      and(eq(monitorRuns.id, runId), eq(monitorRuns.projectId, projectId)),
    );
}

/** Idempotent per run: a retried store step deletes what it wrote before. */
async function replaceRunSnapshots(
  projectId: string,
  runId: string,
  rows: (typeof metricSnapshots.$inferInsert)[],
) {
  await db
    .delete(metricSnapshots)
    .where(
      and(
        eq(metricSnapshots.projectId, projectId),
        eq(metricSnapshots.runId, runId),
      ),
    );
  await executeInBatches(rows, (tx, row) =>
    tx.insert(metricSnapshots).values(row),
  );
}

async function getRunSnapshots(projectId: string, runId: string) {
  return db
    .select()
    .from(metricSnapshots)
    .where(
      and(
        eq(metricSnapshots.projectId, projectId),
        eq(metricSnapshots.runId, runId),
      ),
    );
}

/**
 * Complete values of the given metrics before a run, most recent first, at
 * most `perScope` per metric and scope. Used for previous-snapshot
 * comparisons and two-reading confirmations.
 */
async function completeHistory(input: {
  projectId: string;
  metrics: string[];
  before: string;
  sinceDays: number;
  perScope: number;
}) {
  if (input.metrics.length === 0) return new Map<string, (number | null)[]>();
  const since = new Date(
    Date.parse(input.before) - input.sinceDays * 86_400_000,
  ).toISOString();
  const rows = await db
    .select({
      metric: metricSnapshots.metric,
      scopeKey: metricSnapshots.scopeKey,
      value: metricSnapshots.value,
    })
    .from(metricSnapshots)
    .where(
      and(
        eq(metricSnapshots.projectId, input.projectId),
        inArray(metricSnapshots.metric, input.metrics),
        eq(metricSnapshots.dataQuality, "complete"),
        lt(metricSnapshots.collectedAt, input.before),
        gte(metricSnapshots.collectedAt, since),
      ),
    )
    .orderBy(desc(metricSnapshots.collectedAt))
    .limit(5000);
  const history = new Map<string, (number | null)[]>();
  for (const row of rows) {
    const key = `${row.metric}|${row.scopeKey}`;
    const list = history.get(key) ?? [];
    if (list.length < input.perScope) list.push(row.value);
    history.set(key, list);
  }
  return history;
}

/** Credits spent by this project's monitor runs in the current UTC month. */
async function creditsUsedThisMonth(projectId: string, now: Date) {
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  ).toISOString();
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${monitorRuns.creditsUsed}), 0)`,
    })
    .from(monitorRuns)
    .where(
      and(
        eq(monitorRuns.projectId, projectId),
        gte(monitorRuns.startedAt, monthStart),
      ),
    );
  return Number(row?.total ?? 0);
}

/** The latest complete project-level value of each metric. */
async function latestProjectSnapshots(projectId: string, metrics: string[]) {
  const out = new Map<string, MetricSnapshotRow>();
  for (const metric of metrics) {
    const [row] = await db
      .select()
      .from(metricSnapshots)
      .where(
        and(
          eq(metricSnapshots.projectId, projectId),
          eq(metricSnapshots.metric, metric),
          eq(metricSnapshots.scopeKey, "project"),
          eq(metricSnapshots.dataQuality, "complete"),
        ),
      )
      .orderBy(desc(metricSnapshots.collectedAt))
      .limit(1);
    if (row) out.set(metric, row);
  }
  return out;
}

async function upsertHealthScore(
  row: typeof monitoringHealthScores.$inferInsert,
) {
  const { projectId: _projectId, day: _day, ...update } = row;
  await db
    .insert(monitoringHealthScores)
    .values(row)
    .onConflictDoUpdate({
      target: [monitoringHealthScores.projectId, monitoringHealthScores.day],
      set: update,
    });
}

async function healthHistory(projectId: string, sinceDay: string) {
  return db
    .select()
    .from(monitoringHealthScores)
    .where(
      and(
        eq(monitoringHealthScores.projectId, projectId),
        gte(monitoringHealthScores.day, sinceDay),
      ),
    )
    .orderBy(asc(monitoringHealthScores.day));
}

export const MonitoringRepository = {
  hasRunningRun,
  latestProjectSnapshots,
  upsertHealthScore,
  healthHistory,
  organizationIdForProject,
  getProfile,
  upsertProfile,
  updateProfile,
  getSchedules,
  getSchedule,
  upsertSchedule,
  updateSchedule,
  getDueSchedules,
  claimSchedule,
  recordSkip,
  getAssets,
  getResponsibleUserIds,
  getRules,
  getRule,
  updateRule,
  insertRun,
  getRun,
  updateRun,
  replaceRunSnapshots,
  getRunSnapshots,
  completeHistory,
  creditsUsedThisMonth,
};
