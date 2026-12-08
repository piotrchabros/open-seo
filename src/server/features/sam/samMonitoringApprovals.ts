import { IncidentRepository } from "@/server/features/monitoring/repositories/IncidentRepository";
import { AppError } from "@/server/lib/errors";
import {
  createActionFromIncidentTool,
  updateMonitoringIncidentTool,
} from "@/server/mcp/tools/monitoring-tools";
import type { SamToolApproval } from "@/types/schemas/samApprovals";
import { type ApprovalArgs, FREE, parseInput } from "./samApprovalCosts";

// Monitoring incidents: changing one, and turning one into an Action.

async function incidentTitle(projectId: string, incidentId: string) {
  const incident = await IncidentRepository.getIncident(projectId, incidentId);
  if (!incident) throw new AppError("NOT_FOUND", "Incident not found.");
  return incident.title;
}

export async function describeIncidentUpdate(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(updateMonitoringIncidentTool, args);
  const changes = [
    input.status ? `Status: ${input.status.replace("_", " ")}` : null,
    input.assigneeUserId === null
      ? "Unassigned"
      : input.assigneeUserId
        ? "New assignee"
        : null,
    input.mutedUntil === null
      ? "Unmuted"
      : input.mutedUntil
        ? `Muted until ${input.mutedUntil.slice(0, 10)}`
        : null,
  ].filter((c): c is string => c !== null);
  return {
    ...FREE,
    effect: `Updates the incident "${await incidentTitle(args.projectId, input.incidentId)}".`,
    items: changes,
  };
}

export async function describeIncidentAction(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(createActionFromIncidentTool, args);
  return {
    ...FREE,
    effect: `Adds an action for the incident "${await incidentTitle(args.projectId, input.incidentId)}" to Tasks and marks the incident in progress.`,
  };
}
