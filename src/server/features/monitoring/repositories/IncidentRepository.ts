import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { chunk, sort } from "remeda";
import { db } from "@/db";
import {
  alertIncidents,
  growthActions,
  incidentEvents,
  incidentEvidence,
  projects,
} from "@/db/schema";
import type { IncidentFilters } from "@/types/schemas/monitoring";

export type IncidentRow = typeof alertIncidents.$inferSelect;

/** Open (not resolved) incidents of a project. */
async function findOpen(projectId: string) {
  return db
    .select()
    .from(alertIncidents)
    .where(
      and(
        eq(alertIncidents.projectId, projectId),
        ne(alertIncidents.status, "resolved"),
      ),
    );
}

/** Keys per statement, under D1's 100 bound parameters. */
const KEYS_PER_STATEMENT = 90;

/** The latest incident per key resolved at or after `since`. */
async function findReopenable(
  projectId: string,
  keys: string[],
  since: string,
) {
  const parts = await Promise.all(
    chunk(keys, KEYS_PER_STATEMENT).map((part) =>
      db
        .select()
        .from(alertIncidents)
        .where(
          and(
            eq(alertIncidents.projectId, projectId),
            eq(alertIncidents.status, "resolved"),
            inArray(alertIncidents.incidentKey, part),
            gte(alertIncidents.resolvedAt, since),
          ),
        ),
    ),
  );
  const rows = sort(parts.flat(), (a, b) =>
    (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? ""),
  );
  const latest = new Map<string, IncidentRow>();
  for (const row of rows) {
    if (!latest.has(row.incidentKey)) latest.set(row.incidentKey, row);
  }
  return [...latest.values()];
}

async function getIncident(projectId: string, id: string) {
  const [row] = await db
    .select()
    .from(alertIncidents)
    .where(
      and(eq(alertIncidents.id, id), eq(alertIncidents.projectId, projectId)),
    )
    .limit(1);
  return row ?? null;
}

async function getIncidentDetail(projectId: string, id: string) {
  const incident = await getIncident(projectId, id);
  if (!incident) return null;
  const [evidence, events] = await Promise.all([
    db
      .select()
      .from(incidentEvidence)
      .where(eq(incidentEvidence.incidentId, id))
      .limit(50),
    db
      .select()
      .from(incidentEvents)
      .where(eq(incidentEvents.incidentId, id))
      .orderBy(desc(incidentEvents.createdAt))
      .limit(200),
  ]);
  return { incident, evidence, events };
}

/**
 * Incidents across the organization's live projects, newest first. The
 * cursor is `${detectedAt}|${id}` of the last row of the previous page.
 */
async function listIncidents(organizationId: string, filters: IncidentFilters) {
  const limit = filters.limit ?? 50;
  const [cursorAt, cursorId] = filters.cursor?.split("|") ?? [];
  const rows = await db
    .select({ incident: alertIncidents, projectName: projects.name })
    .from(alertIncidents)
    .innerJoin(projects, eq(projects.id, alertIncidents.projectId))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        sql`${projects.archivedAt} is null`,
        filters.projectId
          ? eq(alertIncidents.projectId, filters.projectId)
          : undefined,
        filters.severity?.length
          ? inArray(alertIncidents.severity, filters.severity)
          : undefined,
        filters.area?.length
          ? inArray(alertIncidents.area, filters.area)
          : undefined,
        filters.status?.length
          ? inArray(alertIncidents.status, filters.status)
          : undefined,
        filters.from ? gte(alertIncidents.detectedAt, filters.from) : undefined,
        filters.to ? lt(alertIncidents.detectedAt, filters.to) : undefined,
        filters.assignee === "none"
          ? isNull(alertIncidents.assigneeUserId)
          : filters.assignee
            ? eq(alertIncidents.assigneeUserId, filters.assignee)
            : undefined,
        cursorAt && cursorId
          ? or(
              lt(alertIncidents.detectedAt, cursorAt),
              and(
                eq(alertIncidents.detectedAt, cursorAt),
                lt(alertIncidents.id, cursorId),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(alertIncidents.detectedAt), desc(alertIncidents.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1)?.incident;
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? `${last.detectedAt}|${last.id}` : null,
  };
}

async function getIncidentsByIds(projectId: string, ids: string[]) {
  const rows: IncidentRow[] = [];
  // D1 binds at most 100 parameters per statement.
  for (let i = 0; i < ids.length; i += 90) {
    rows.push(
      ...(await db
        .select()
        .from(alertIncidents)
        .where(
          and(
            eq(alertIncidents.projectId, projectId),
            inArray(alertIncidents.id, ids.slice(i, i + 90)),
          ),
        )),
    );
  }
  return rows;
}

/** Open incident counts per area and severity, for health scores. */
async function openCounts(projectId: string) {
  return db
    .select({
      area: alertIncidents.area,
      severity: alertIncidents.severity,
      assetId: alertIncidents.assetId,
      id: alertIncidents.id,
    })
    .from(alertIncidents)
    .where(
      and(
        eq(alertIncidents.projectId, projectId),
        ne(alertIncidents.status, "resolved"),
      ),
    );
}

/** Open incidents, critical first, then most recently seen. */
async function activeIncidents(projectId: string, limit: number) {
  return db
    .select()
    .from(alertIncidents)
    .where(
      and(
        eq(alertIncidents.projectId, projectId),
        ne(alertIncidents.status, "resolved"),
      ),
    )
    .orderBy(
      sql`case when ${alertIncidents.severity} = 'critical' then 0 else 1 end`,
      desc(alertIncidents.lastSeenAt),
    )
    .limit(limit);
}

async function recentEvents(projectId: string, limit: number) {
  return db
    .select({
      id: incidentEvents.id,
      kind: incidentEvents.kind,
      createdAt: incidentEvents.createdAt,
      incidentId: alertIncidents.id,
      title: alertIncidents.title,
      severity: alertIncidents.severity,
    })
    .from(incidentEvents)
    .innerJoin(alertIncidents, eq(alertIncidents.id, incidentEvents.incidentId))
    .where(eq(alertIncidents.projectId, projectId))
    .orderBy(desc(incidentEvents.createdAt), desc(incidentEvents.id))
    .limit(limit);
}

/** Actions created from this project's incidents that are still to do. */
async function openLinkedActions(projectId: string) {
  return db
    .select({
      actionId: growthActions.id,
      title: growthActions.title,
      status: growthActions.status,
      incidentId: alertIncidents.id,
    })
    .from(alertIncidents)
    .innerJoin(growthActions, eq(growthActions.id, alertIncidents.actionId))
    .where(
      and(
        eq(alertIncidents.projectId, projectId),
        eq(growthActions.projectId, projectId),
        inArray(growthActions.status, ["proposed", "open", "in_progress"]),
      ),
    )
    .orderBy(desc(alertIncidents.lastSeenAt));
}

export const IncidentRepository = {
  activeIncidents,
  recentEvents,
  openLinkedActions,
  getIncidentsByIds,
  findOpen,
  findReopenable,
  getIncident,
  getIncidentDetail,
  listIncidents,
  openCounts,
};
