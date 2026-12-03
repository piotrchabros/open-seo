import { and, asc, eq, getTableColumns } from "drizzle-orm";
import { db } from "@/db";
import {
  growthActionEvents,
  growthActionEvidence,
  growthActions,
  growthActionSources,
  growthActionTargets,
} from "@/db/schema";

export function inProject(projectId: string, actionId?: string) {
  return and(
    eq(growthActions.projectId, projectId),
    actionId === undefined ? undefined : eq(growthActions.id, actionId),
  );
}

// Each read covers the project, or one of its actions when `actionId` is set.
export async function listActions(projectId: string, actionId?: string) {
  return db.select().from(growthActions).where(inProject(projectId, actionId));
}

export async function listSources(projectId: string, actionId?: string) {
  return db
    .select(getTableColumns(growthActionSources))
    .from(growthActionSources)
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionSources.actionId),
    )
    .where(inProject(projectId, actionId))
    .orderBy(asc(growthActionSources.sourceKey));
}

export async function listTargets(projectId: string, actionId?: string) {
  return db
    .select(getTableColumns(growthActionTargets))
    .from(growthActionTargets)
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionTargets.actionId),
    )
    .where(inProject(projectId, actionId))
    .orderBy(asc(growthActionTargets.targetKey));
}

export async function listEvidence(projectId: string, actionId?: string) {
  const { position, evidenceKey } = growthActionEvidence;
  return db
    .select(getTableColumns(growthActionEvidence))
    .from(growthActionEvidence)
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionEvidence.actionId),
    )
    .where(inProject(projectId, actionId))
    .orderBy(asc(position), asc(evidenceKey));
}

async function listEvents(projectId: string, actionId: string) {
  const { createdAt, id } = growthActionEvents;
  return db
    .select(getTableColumns(growthActionEvents))
    .from(growthActionEvents)
    .innerJoin(growthActions, eq(growthActions.id, growthActionEvents.actionId))
    .where(inProject(projectId, actionId))
    .orderBy(asc(createdAt), asc(id));
}

export async function getActionDetail(projectId: string, actionId: string) {
  const [[action], sources, targets, evidence, events] = await Promise.all([
    listActions(projectId, actionId),
    listSources(projectId, actionId),
    listTargets(projectId, actionId),
    listEvidence(projectId, actionId),
    listEvents(projectId, actionId),
  ]);
  return action ? { action, sources, targets, evidence, events } : null;
}
