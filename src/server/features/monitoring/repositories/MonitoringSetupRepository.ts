import { and, eq, gte, inArray, isNotNull, ne, notExists } from "drizzle-orm";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  alertIncidents,
  member,
  monitoredAssets,
  monitoringProfiles,
  monitoringSubscriptions,
  projects,
  monitoredBacklinkDomains,
  projectResponsibleMembers,
  rankCheckRuns,
  rankSnapshots,
  rankTrackingConfigs,
  rankTrackingKeywords,
  thresholdRules,
} from "@/db/schema";
import type { DomainMark } from "@/types/schemas/monitoring";

// Writes behind the monitoring configuration screens, scoped by projectId.

async function replaceResponsibleMembers(projectId: string, userIds: string[]) {
  await runBatch((tx) => [
    tx
      .delete(projectResponsibleMembers)
      .where(eq(projectResponsibleMembers.projectId, projectId)),
    ...userIds.map((userId, position) =>
      tx
        .insert(projectResponsibleMembers)
        .values({ projectId, userId, position }),
    ),
  ]);
}

async function insertRules(rows: (typeof thresholdRules.$inferInsert)[]) {
  await runBatch((tx) =>
    rows.map((row) =>
      tx.insert(thresholdRules).values(row).onConflictDoNothing(),
    ),
  );
}

async function insertAssets(rows: (typeof monitoredAssets.$inferInsert)[]) {
  if (rows.length === 0) return;
  await runBatch((tx) =>
    rows.map((row) =>
      tx.insert(monitoredAssets).values(row).onConflictDoNothing(),
    ),
  );
}

async function updateAsset(
  projectId: string,
  id: string,
  patch: Partial<typeof monitoredAssets.$inferInsert>,
) {
  await db
    .update(monitoredAssets)
    .set(patch)
    .where(
      and(eq(monitoredAssets.id, id), eq(monitoredAssets.projectId, projectId)),
    );
}

async function deleteAssets(projectId: string, ids: string[]) {
  for (let i = 0; i < ids.length; i += 90) {
    await db
      .delete(monitoredAssets)
      .where(
        and(
          eq(monitoredAssets.projectId, projectId),
          inArray(monitoredAssets.id, ids.slice(i, i + 90)),
        ),
      );
  }
}

/** Tracked keywords of the project's active Rank Tracker configs. */
async function trackedKeywords(projectId: string) {
  return db
    .select({
      id: rankTrackingKeywords.id,
      keyword: rankTrackingKeywords.keyword,
      searchVolume: rankTrackingKeywords.searchVolume,
      configId: rankTrackingKeywords.configId,
    })
    .from(rankTrackingKeywords)
    .innerJoin(
      rankTrackingConfigs,
      eq(rankTrackingConfigs.id, rankTrackingKeywords.configId),
    )
    .where(
      and(
        eq(rankTrackingConfigs.projectId, projectId),
        eq(rankTrackingConfigs.isActive, true),
      ),
    );
}

/** Keyword ids a completed full (non-subset) tracker run checked since `since`. */
async function keywordsCheckedByFullRunSince(
  projectId: string,
  keywordIds: string[],
  since: string,
) {
  const checked = new Set<string>();
  // D1 binds at most 100 parameters per statement.
  for (let i = 0; i < keywordIds.length; i += 90) {
    const rows = await db
      .selectDistinct({ id: rankSnapshots.trackingKeywordId })
      .from(rankSnapshots)
      .innerJoin(rankCheckRuns, eq(rankCheckRuns.id, rankSnapshots.runId))
      .where(
        and(
          eq(rankCheckRuns.projectId, projectId),
          eq(rankCheckRuns.isSubsetRun, false),
          eq(rankCheckRuns.status, "completed"),
          gte(rankCheckRuns.startedAt, since),
          inArray(rankSnapshots.trackingKeywordId, keywordIds.slice(i, i + 90)),
        ),
      );
    for (const r of rows) checked.add(r.id);
  }
  return checked;
}

async function getDomainMarks(projectId: string) {
  return db
    .select({
      id: monitoredBacklinkDomains.id,
      domain: monitoredBacklinkDomains.domain,
      mark: monitoredBacklinkDomains.mark,
    })
    .from(monitoredBacklinkDomains)
    .where(
      and(
        eq(monitoredBacklinkDomains.projectId, projectId),
        isNotNull(monitoredBacklinkDomains.mark),
      ),
    );
}

/**
 * Sets marks by domain. A domain not seen by a backlink run yet gets a row
 * now, so its mark applies from the first run on.
 */
async function saveDomainMarks(
  projectId: string,
  marks: { domain: string; mark: DomainMark | null }[],
) {
  await runBatch((tx) =>
    marks.map(({ domain, mark }) =>
      tx
        .insert(monitoredBacklinkDomains)
        .values({ id: crypto.randomUUID(), projectId, domain, mark })
        .onConflictDoUpdate({
          target: [
            monitoredBacklinkDomains.projectId,
            monitoredBacklinkDomains.domain,
          ],
          set: { mark },
        }),
    ),
  );
}

/**
 * A member left the organization: their responsible-member and subscription
 * rows go, and their open incidents become unassigned. Returns the monitored
 * projects now left without a responsible member.
 */
async function removeMember(organizationId: string, userId: string) {
  const orgProjects = (
    await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.organizationId, organizationId))
  ).map((p) => p.id);
  for (let i = 0; i < orgProjects.length; i += 90) {
    const ids = orgProjects.slice(i, i + 90);
    await runBatch((tx) => [
      tx
        .delete(projectResponsibleMembers)
        .where(
          and(
            eq(projectResponsibleMembers.userId, userId),
            inArray(projectResponsibleMembers.projectId, ids),
          ),
        ),
      tx
        .delete(monitoringSubscriptions)
        .where(
          and(
            eq(monitoringSubscriptions.userId, userId),
            inArray(monitoringSubscriptions.projectId, ids),
          ),
        ),
      tx
        .update(alertIncidents)
        .set({ assigneeUserId: null })
        .where(
          and(
            eq(alertIncidents.assigneeUserId, userId),
            ne(alertIncidents.status, "resolved"),
            inArray(alertIncidents.projectId, ids),
          ),
        ),
    ]);
  }
  return db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .innerJoin(
      monitoringProfiles,
      eq(monitoringProfiles.projectId, projects.id),
    )
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(monitoringProfiles.enabled, true),
        notExists(
          db
            .select({ userId: projectResponsibleMembers.userId })
            .from(projectResponsibleMembers)
            .where(eq(projectResponsibleMembers.projectId, projects.id)),
        ),
      ),
    );
}

/** Owners and admins of an organization (sign-in modes with member rows). */
async function organizationAdmins(organizationId: string) {
  const rows = await db
    .select({ userId: member.userId })
    .from(member)
    .where(
      and(
        eq(member.organizationId, organizationId),
        inArray(member.role, ["owner", "admin"]),
      ),
    );
  return rows.map((r) => r.userId);
}

export const MonitoringSetupRepository = {
  removeMember,
  organizationAdmins,
  replaceResponsibleMembers,
  insertRules,
  insertAssets,
  updateAsset,
  deleteAssets,
  trackedKeywords,
  keywordsCheckedByFullRunSince,
  getDomainMarks,
  saveDomainMarks,
};
