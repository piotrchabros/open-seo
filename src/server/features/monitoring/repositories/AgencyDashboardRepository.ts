import { and, desc, eq, gte, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  alertIncidents,
  backlinkChanges,
  monitorRuns,
  monitorSchedules,
  monitoringHealthScores,
  monitoringProfiles,
  projects,
} from "@/db/schema";

// One aggregate per measure across the organization's monitored projects.
// Every query joins projects on organization_id; nothing reads a project id
// from the caller.

const inOrganization = (organizationId: string) =>
  and(eq(projects.organizationId, organizationId), isNull(projects.archivedAt));

async function monitoredProjects(organizationId: string) {
  return db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .innerJoin(
      monitoringProfiles,
      eq(monitoringProfiles.projectId, projects.id),
    )
    .where(
      and(inOrganization(organizationId), eq(monitoringProfiles.enabled, true)),
    )
    .orderBy(projects.name);
}

async function openIncidentCounts(organizationId: string) {
  return db
    .select({
      projectId: alertIncidents.projectId,
      severity: alertIncidents.severity,
      count: sql<number>`count(*)`,
    })
    .from(alertIncidents)
    .innerJoin(projects, eq(projects.id, alertIncidents.projectId))
    .where(
      and(
        inOrganization(organizationId),
        ne(alertIncidents.status, "resolved"),
      ),
    )
    .groupBy(alertIncidents.projectId, alertIncidents.severity);
}

/** Daily scores since a day, for the latest score and the largest drop. */
async function healthScoresSince(organizationId: string, sinceDay: string) {
  return db
    .select({
      projectId: monitoringHealthScores.projectId,
      day: monitoringHealthScores.day,
      score: monitoringHealthScores.score,
    })
    .from(monitoringHealthScores)
    .innerJoin(projects, eq(projects.id, monitoringHealthScores.projectId))
    .where(
      and(
        inOrganization(organizationId),
        gte(monitoringHealthScores.day, sinceDay),
      ),
    )
    .orderBy(monitoringHealthScores.day);
}

async function enabledSchedules(organizationId: string) {
  return db
    .select({
      projectId: monitorSchedules.projectId,
      monitor: monitorSchedules.monitor,
      frequency: monitorSchedules.frequency,
      lastSuccessAt: monitorSchedules.lastSuccessAt,
      lastEstimatedCredits: monitorSchedules.lastEstimatedCredits,
    })
    .from(monitorSchedules)
    .innerJoin(projects, eq(projects.id, monitorSchedules.projectId))
    .where(
      and(inOrganization(organizationId), eq(monitorSchedules.enabled, true)),
    );
}

async function domainChangesSince(
  organizationId: string,
  kind: "lost_domain" | "new_domain",
  since: string,
) {
  return db
    .select({
      projectId: backlinkChanges.projectId,
      count: sql<number>`count(*)`,
    })
    .from(backlinkChanges)
    .innerJoin(projects, eq(projects.id, backlinkChanges.projectId))
    .where(
      and(
        inOrganization(organizationId),
        eq(backlinkChanges.kind, kind),
        gte(backlinkChanges.detectedAt, since),
      ),
    )
    .groupBy(backlinkChanges.projectId);
}

async function incidentsSince(
  organizationId: string,
  event: "opened" | "resolved",
  since: string,
) {
  const at =
    event === "opened" ? alertIncidents.detectedAt : alertIncidents.resolvedAt;
  return db
    .select({
      projectId: alertIncidents.projectId,
      count: sql<number>`count(*)`,
    })
    .from(alertIncidents)
    .innerJoin(projects, eq(projects.id, alertIncidents.projectId))
    .where(and(inOrganization(organizationId), gte(at, since)))
    .groupBy(alertIncidents.projectId);
}

async function rankDropsSince(organizationId: string, since: string) {
  return db
    .select({
      projectId: alertIncidents.projectId,
      count: sql<number>`count(*)`,
    })
    .from(alertIncidents)
    .innerJoin(projects, eq(projects.id, alertIncidents.projectId))
    .where(
      and(
        inOrganization(organizationId),
        eq(alertIncidents.area, "rankings"),
        gte(alertIncidents.detectedAt, since),
      ),
    )
    .groupBy(alertIncidents.projectId);
}

async function creditsUsedSince(organizationId: string, since: string) {
  return db
    .select({
      projectId: monitorRuns.projectId,
      total: sql<number>`coalesce(sum(${monitorRuns.creditsUsed}), 0)`,
    })
    .from(monitorRuns)
    .innerJoin(projects, eq(projects.id, monitorRuns.projectId))
    .where(
      and(inOrganization(organizationId), gte(monitorRuns.startedAt, since)),
    )
    .groupBy(monitorRuns.projectId);
}

async function recentlyResolved(organizationId: string, limit: number) {
  return db
    .select({
      id: alertIncidents.id,
      projectId: alertIncidents.projectId,
      projectName: projects.name,
      title: alertIncidents.title,
      severity: alertIncidents.severity,
      resolvedAt: alertIncidents.resolvedAt,
    })
    .from(alertIncidents)
    .innerJoin(projects, eq(projects.id, alertIncidents.projectId))
    .where(
      and(
        inOrganization(organizationId),
        eq(alertIncidents.status, "resolved"),
      ),
    )
    .orderBy(desc(alertIncidents.resolvedAt))
    .limit(limit);
}

export const AgencyDashboardRepository = {
  monitoredProjects,
  openIncidentCounts,
  healthScoresSince,
  enabledSchedules,
  domainChangesSince,
  incidentsSince,
  rankDropsSince,
  creditsUsedSince,
  recentlyResolved,
};
