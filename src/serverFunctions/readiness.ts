import { createServerFn } from "@tanstack/react-start";
import { ReadinessService } from "@/server/features/readiness/services/ReadinessService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  getReadinessAuditSchema,
  readinessHistoryInputSchema,
  readinessProjectSchema,
  startReadinessAuditSchema,
} from "@/types/schemas/readiness";

export const startReadinessAudit = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(startReadinessAuditSchema)
  .handler(async ({ data, context }) =>
    ReadinessService.startAudit({
      customer: {
        organizationId: context.organizationId,
        userId: context.userId,
        userEmail: context.userEmail,
        projectId: context.projectId,
      },
      urls: data.urls,
    }),
  );

export const getReadinessOverview = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(readinessProjectSchema)
  .handler(async ({ context }) =>
    ReadinessService.getOverview({
      projectId: context.projectId,
      organizationId: context.organizationId,
    }),
  );

export const getReadinessAudit = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(getReadinessAuditSchema)
  .handler(async ({ data, context }) =>
    ReadinessService.getAudit({
      projectId: context.projectId,
      organizationId: context.organizationId,
      auditId: data.auditId,
    }),
  );

export const listReadinessAudits = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(readinessHistoryInputSchema)
  .handler(async ({ data, context }) =>
    ReadinessService.listAudits({
      projectId: context.projectId,
      cursor: data.cursor,
      url: data.url,
    }),
  );
