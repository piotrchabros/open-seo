import { and, eq } from "drizzle-orm";
import { runBatch } from "@/db/runBatch";
import { alertIncidents, incidentEvents } from "@/db/schema";
import { listAssignableMembers } from "@/server/features/growth-actions/services/assignees";
import { createAction } from "@/server/features/growth-actions/services/editActions";
import type { ActionActor } from "@/server/features/growth-actions/types";
import { AppError } from "@/server/lib/errors";
import { AREA_ACTION_TYPES } from "@/shared/monitoring/rules";
import type {
  IncidentFilters,
  UpdateIncidentInput,
} from "@/types/schemas/monitoring";
import { IncidentRepository } from "../repositories/IncidentRepository";
import { refreshHealthScore } from "./healthScore";
import { sendAssignmentNotification } from "./monitoringNotifications";

// What people do with an incident (FR-051, FR-056 to FR-058): read it, move it
// through its statuses, assign, mute, close by hand, and turn it into an
// Action. Every change is written to the incident's history with its actor.

type Scope = { organizationId: string; userId: string };
type ProjectScope = Scope & { projectId: string };

async function listIncidents(
  scope: Scope,
  filters: Omit<IncidentFilters, "assignee"> & { assignee?: string },
) {
  const assignee = filters.assignee === "me" ? scope.userId : filters.assignee;
  return IncidentRepository.listIncidents(scope.organizationId, {
    ...filters,
    assignee,
  });
}

async function loadIncident(projectId: string, incidentId: string) {
  const incident = await IncidentRepository.getIncident(projectId, incidentId);
  if (!incident) throw new AppError("NOT_FOUND", "Incident not found.");
  return incident;
}

async function getIncident(scope: ProjectScope, incidentId: string) {
  const detail = await IncidentRepository.getIncidentDetail(
    scope.projectId,
    incidentId,
  );
  if (!detail) throw new AppError("NOT_FOUND", "Incident not found.");
  const members = await listAssignableMembers({
    organizationId: scope.organizationId,
  });
  return { ...detail, members };
}

async function updateIncident(
  scope: ProjectScope,
  input: Omit<UpdateIncidentInput, "incidentId"> & { incidentId: string },
) {
  const incident = await loadIncident(scope.projectId, input.incidentId);
  if (incident.status === "resolved") {
    throw new AppError("VALIDATION_ERROR", "This incident is resolved.");
  }
  if (input.assigneeUserId) {
    const members = await listAssignableMembers({
      organizationId: scope.organizationId,
    });
    if (!members.some((m) => m.userId === input.assigneeUserId)) {
      throw new AppError("INVALID_ASSIGNEE");
    }
  }

  const at = new Date().toISOString();
  const patch: Partial<typeof alertIncidents.$inferInsert> = { updatedAt: at };
  const events: (typeof incidentEvents.$inferInsert)[] = [];
  const addEvent = (
    kind: (typeof incidentEvents.$inferInsert)["kind"],
    fromValue: string | null,
    toValue: string | null,
  ) => {
    const id = crypto.randomUUID();
    events.push({
      id,
      incidentId: incident.id,
      kind,
      actorUserId: scope.userId,
      fromValue,
      toValue,
      createdAt: at,
    });
    return id;
  };

  if (input.status && input.status !== incident.status) {
    if (input.status === "resolved") {
      Object.assign(patch, {
        status: "resolved",
        resolvedAt: at,
        resolvedValue: incident.currentValue,
        resolutionReason: "manual",
      });
      addEvent("resolved", incident.status, "manual");
    } else {
      patch.status = input.status;
      addEvent("status_changed", incident.status, input.status);
    }
  }
  let assignmentEventId: string | null = null;
  if (
    input.assigneeUserId !== undefined &&
    input.assigneeUserId !== incident.assigneeUserId
  ) {
    patch.assigneeUserId = input.assigneeUserId;
    assignmentEventId = addEvent(
      "assigned",
      incident.assigneeUserId,
      input.assigneeUserId,
    );
  }
  if (
    input.mutedUntil !== undefined &&
    input.mutedUntil !== incident.mutedUntil
  ) {
    patch.mutedUntil = input.mutedUntil;
    addEvent("muted", incident.mutedUntil, input.mutedUntil);
  }
  if (events.length === 0) return incident;

  await runBatch((tx) => [
    tx
      .update(alertIncidents)
      .set(patch)
      .where(
        and(
          eq(alertIncidents.id, incident.id),
          eq(alertIncidents.projectId, scope.projectId),
        ),
      ),
    ...events.map((e) => tx.insert(incidentEvents).values(e)),
  ]);
  if (patch.status === "resolved") await refreshHealthScore(scope.projectId);
  if (assignmentEventId && input.assigneeUserId) {
    await sendAssignmentNotification({
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      incidentId: incident.id,
      severity: incident.severity,
      assigneeUserId: input.assigneeUserId,
      actorUserId: scope.userId,
      eventId: assignmentEventId,
    });
  }
  return loadIncident(scope.projectId, incident.id);
}

/**
 * One Action per incident (FR-057): prefilled from the incident, linked both
 * ways, and the incident moves to in progress. Finishing the Action does not
 * resolve the incident; the data does.
 */
async function createActionFromIncident(
  scope: ProjectScope,
  incidentId: string,
  actor: ActionActor = { kind: "user", userId: scope.userId, label: null },
) {
  const detail = await IncidentRepository.getIncidentDetail(
    scope.projectId,
    incidentId,
  );
  if (!detail) throw new AppError("NOT_FOUND", "Incident not found.");
  const { incident, evidence } = detail;
  if (incident.actionId) {
    return { actionId: incident.actionId, alreadyExists: true };
  }
  const pageUrl = evidence.find(
    (e) => incident.scopeType === "page" && e.href,
  )?.href;
  const result = await createAction({
    projectId: scope.projectId,
    organizationId: scope.organizationId,
    actor,
    dedupeKey: `monitoring_incident:${incident.id}`,
    type: AREA_ACTION_TYPES[incident.area],
    title: incident.title.slice(0, 200),
    reason: incident.description.slice(0, 2000),
    steps: incident.suggestedFix.slice(0, 5000),
    opportunity: incident.severity === "critical" ? "high" : "medium",
    effort: "small",
    assigneeUserId: incident.assigneeUserId ?? undefined,
    targets: pageUrl ? [{ kind: "page", url: pageUrl }] : undefined,
    evidence: evidence.slice(0, 20).map((e) => ({
      kind: e.href ? "link" : "metric",
      label: e.label,
      valueText: e.valueText,
      href: e.href,
    })),
  });

  const at = new Date().toISOString();
  await runBatch((tx) => [
    tx
      .update(alertIncidents)
      .set({
        actionId: result.actionId,
        updatedAt: at,
        ...(incident.status !== "resolved" && { status: "in_progress" }),
      })
      .where(
        and(
          eq(alertIncidents.id, incident.id),
          eq(alertIncidents.projectId, scope.projectId),
        ),
      ),
    tx.insert(incidentEvents).values({
      id: crypto.randomUUID(),
      incidentId: incident.id,
      kind: "action_created",
      actorUserId: scope.userId,
      fromValue: null,
      toValue: result.actionId,
      createdAt: at,
    }),
  ]);
  return result;
}

export const IncidentWorkService = {
  listIncidents,
  getIncident,
  updateIncident,
  createActionFromIncident,
};
