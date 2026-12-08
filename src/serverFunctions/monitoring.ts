import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { BacklinkChangeService } from "@/server/features/monitoring/services/BacklinkChangeService";
import { MonitoringCostService } from "@/server/features/monitoring/services/MonitoringCostService";
import { MonitoringRunService } from "@/server/features/monitoring/services/MonitoringRunService";
import { MonitoringSetupService } from "@/server/features/monitoring/services/MonitoringSetupService";
import { DashboardService } from "@/server/features/monitoring/services/dashboards";
import { IncidentWorkService } from "@/server/features/monitoring/services/IncidentWorkService";
import { NotificationService } from "@/server/features/monitoring/services/NotificationService";
import {
  requireAuthenticatedContext,
  requireProjectContext,
} from "@/serverFunctions/middleware";
import {
  MONITOR_TYPES,
  backlinkChangeFiltersSchema,
  costDraftSchema,
  incidentFiltersSchema,
  notificationPreferencesSchema,
  runMonitorNowSchema,
  saveAssetsSchema,
  saveDomainMarksSchema,
  saveRuleSchema,
  saveSetupSchema,
  updateIncidentSchema,
} from "@/types/schemas/monitoring";

const project = z.object({ projectId: z.string().min(1) });

type ProjectContext = {
  projectId: string;
  organizationId: string;
  userId: string;
  project: { domain?: string | null };
};

const scopeOf = (context: ProjectContext) => ({
  projectId: context.projectId,
  organizationId: context.organizationId,
  userId: context.userId,
  domain: context.project.domain ?? null,
});

export const getMonitoringSetup = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(project)
  .handler(async ({ context }) =>
    MonitoringSetupService.getSetup(scopeOf(context)),
  );

export const estimateMonitoringCost = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(costDraftSchema.extend(project.shape))
  .handler(async ({ data, context }) =>
    MonitoringCostService.estimate(context.projectId, data),
  );

export const saveMonitoringSetup = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(saveSetupSchema.extend(project.shape))
  .handler(async ({ data, context }) =>
    MonitoringSetupService.saveSetup(scopeOf(context), data),
  );

export const saveMonitoredAssets = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(saveAssetsSchema.extend(project.shape))
  .handler(async ({ data, context }) =>
    MonitoringSetupService.saveAssets(scopeOf(context), data),
  );

export const saveBacklinkDomainMarks = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(saveDomainMarksSchema.extend(project.shape))
  .handler(async ({ data, context }) =>
    MonitoringSetupService.saveDomainMarks(context.projectId, data.marks),
  );

export const saveThresholdRule = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(z.intersection(saveRuleSchema, project))
  .handler(async ({ data, context }) =>
    MonitoringSetupService.saveRule(scopeOf(context), data),
  );

export const getMonitorRunCost = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(project.extend({ monitor: z.enum(MONITOR_TYPES) }))
  .handler(async ({ data, context }) => ({
    credits: await MonitoringRunService.runCost(
      context.projectId,
      data.monitor,
    ),
  }));

export const runMonitorNow = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(runMonitorNowSchema.extend(project.shape))
  .handler(async ({ data, context }) =>
    MonitoringRunService.runNow({
      projectId: context.projectId,
      organizationId: context.organizationId,
      monitor: data.monitor,
      maxCostCredits: data.maxCostCredits,
    }),
  );

export const listBacklinkChanges = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(backlinkChangeFiltersSchema.extend(project.shape))
  .handler(async ({ data, context }) =>
    BacklinkChangeService.listChanges(context.projectId, data),
  );

export const getProjectMonitoringDashboard = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(project)
  .handler(async ({ context }) =>
    DashboardService.getProjectDashboard(context.projectId),
  );

export const getAgencyMonitoringDashboard = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .validator(
    z.object({
      sort: z.enum(["critical", "health", "drop"]).default("critical"),
    }),
  )
  .handler(async ({ data, context }) =>
    DashboardService.getAgencyDashboard(context.organizationId, data.sort),
  );

// Incidents. The alert center lists across the organization's projects; a
// single incident is always read and changed through its project.

const incidentRef = project.extend({ incidentId: z.string().min(1) });

export const listIncidents = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .validator(incidentFiltersSchema)
  .handler(async ({ data, context }) =>
    IncidentWorkService.listIncidents(
      { organizationId: context.organizationId, userId: context.userId },
      data,
    ),
  );

export const getIncident = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(incidentRef)
  .handler(async ({ data, context }) =>
    IncidentWorkService.getIncident(scopeOf(context), data.incidentId),
  );

export const updateIncident = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(updateIncidentSchema.extend(project.shape))
  .handler(async ({ data, context }) =>
    IncidentWorkService.updateIncident(scopeOf(context), data),
  );

export const createActionFromIncident = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(incidentRef)
  .handler(async ({ data, context }) =>
    IncidentWorkService.createActionFromIncident(
      scopeOf(context),
      data.incidentId,
    ),
  );

// Notifications: the caller's own, in the active organization.

const userScope = (context: { organizationId: string; userId: string }) => ({
  organizationId: context.organizationId,
  userId: context.userId,
});

export const listMonitoringNotifications = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .validator(z.object({ cursor: z.string().min(1).optional() }))
  .handler(async ({ data, context }) =>
    NotificationService.list(userScope(context), data.cursor),
  );

export const markNotificationsRead = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(
    z.object({
      ids: z.union([z.array(z.string().min(1)).max(200), z.literal("all")]),
    }),
  )
  .handler(async ({ data, context }) =>
    NotificationService.markRead(userScope(context), data.ids),
  );

export const getNotificationPreferences = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(async ({ context }) =>
    NotificationService.getPreferences(userScope(context)),
  );

export const saveNotificationPreferences = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(notificationPreferencesSchema)
  .handler(async ({ data, context }) =>
    NotificationService.savePreferences(userScope(context), data),
  );
