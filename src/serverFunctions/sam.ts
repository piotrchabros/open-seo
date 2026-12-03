import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { waitUntil } from "cloudflare:workers";
import { z } from "zod";
import {
  requireAuthenticatedContext,
  requireProjectContext,
} from "@/serverFunctions/middleware";
import {
  getAgentSuggestions as listAgentSuggestions,
  startAnalysisConversation as startConversation,
} from "@/server/features/growth-analysis/services/analysisConversation";
import { AppError } from "@/server/lib/errors";
import { captureServerEvent } from "@/server/lib/posthog";
import { SamSessionRepository } from "@/server/features/sam/SamSessionRepository";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { getPublicOrigin } from "@/server/mcp/public-origin";
import { samToolApprovalSchema } from "@/types/schemas/samApprovals";

// The ensure-user middleware authorizes `projectId` against the caller's org
// (ADR 0001); requireProjectContext exposes the verified project.
const projectScopedSchema = z.object({ projectId: z.string().min(1) });

function captureSessionCreate(
  context: { userId: string; organizationId: string; projectId: string },
  sessionId: string,
) {
  waitUntil(
    captureServerEvent({
      distinctId: context.userId,
      event: "sam:session_create",
      organizationId: context.organizationId,
      properties: { project_id: context.projectId, session_id: sessionId },
    }),
  );
}

// Lists the SAM chat sessions for a project (newest first) for the side-panel.
export const listSamSessions = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(projectScopedSchema)
  .handler(async ({ context }) => {
    return SamSessionRepository.listSessionsForProject(
      context.projectId,
      context.userId,
    );
  });

// Creates a new SAM chat session and returns its id; the client then opens a DO
// connection keyed by that id.
export const createSamSession = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectScopedSchema)
  .handler(async ({ context }) => {
    const session = await SamSessionRepository.createSession({
      projectId: context.projectId,
      userId: context.userId,
    });
    if (!session) {
      throw new AppError("INTERNAL_ERROR", "Failed to create chat session");
    }
    captureSessionCreate(context, session.id);
    return { id: session.id };
  });

// Opens a chat that already holds the results of a finished growth analysis.
export const startAnalysisConversation = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(projectScopedSchema.extend({ analysisId: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    const result = await startConversation({
      projectId: context.projectId,
      userId: context.userId,
      analysisId: data.analysisId,
      origin: getPublicOrigin(getRequest()),
    });
    captureSessionCreate(context, result.sessionId);
    return result;
  });

// Starter questions that the project's data can answer.
export const getAgentSuggestions = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(projectScopedSchema)
  .handler(({ context }) => listAgentSuggestions(context.projectId));

const archiveSchema = z.object({ sessionId: z.string().min(1) });

// Archives a SAM chat session: it disappears from the list and can no longer
// be opened, but the registry row and the DO's transcript are kept so a future
// unarchive can restore it. There is no unarchive UI yet.
export const archiveSamSession = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(archiveSchema)
  .handler(async ({ data, context }) => {
    // Authorize against the session's project (the canonical project-access
    // path), not the caller's org directly.
    const session = await SamSessionRepository.getActiveSession(
      data.sessionId,
      context.userId,
    );
    const project = session
      ? await ProjectRepository.getProjectForOrganization(
          session.projectId,
          context.organizationId,
        )
      : null;
    if (!session || !project) {
      throw new AppError("NOT_FOUND", "Chat session not found");
    }
    await SamSessionRepository.archiveSession(data.sessionId);
    waitUntil(
      captureServerEvent({
        distinctId: context.userId,
        event: "sam:session_archive",
        organizationId: context.organizationId,
        properties: { project_id: project.id, session_id: session.id },
      }),
    );
    return { ok: true };
  });

// What one tool call waiting for approval does and costs. POST because keyword
// and prompt lists can exceed a URL; the tool schemas it needs are costly at
// startup, hence the dynamic import.
export const getSamToolApproval = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(samToolApprovalSchema)
  .handler(async ({ data, context }) => {
    const { describeToolApproval } =
      await import("@/server/features/sam/samToolApprovals");
    return describeToolApproval({
      toolName: data.toolName,
      input: data.input,
      projectId: context.projectId,
      organizationId: context.organizationId,
      userId: context.userId,
      userEmail: context.userEmail,
    });
  });
