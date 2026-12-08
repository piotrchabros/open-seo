/* eslint-disable max-lines -- the six monitoring MCP tools share their scope and output helpers */
import { z } from "zod";
import { BacklinkChangeService } from "@/server/features/monitoring/services/BacklinkChangeService";
import { DashboardService } from "@/server/features/monitoring/services/dashboards";
import { IncidentWorkService } from "@/server/features/monitoring/services/IncidentWorkService";
import { ProjectService } from "@/server/features/projects/services/ProjectService";
import { AppError } from "@/server/lib/errors";
import { mcpActor } from "@/server/mcp/action-actor";
import { buildProjectMeta, type ToolContext } from "@/server/mcp/context";
import { mcpResponse, truncatePreview } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import { buildDashboardUrl } from "@/server/mcp/urls";
import {
  AREAS,
  BACKLINK_CHANGE_KINDS,
  INCIDENT_STATUSES,
  SEVERITIES,
} from "@/types/schemas/monitoring";

// Monitoring for agents (FR-090 to FR-096): read the summary, incidents and
// backlink changes, move an incident along and turn it into an Action. No
// tool turns monitoring on or edits monitors, pages, rules or limits.

const monitoringPath = (projectId: string) => `/p/${projectId}/monitoring`;
const alertsPath = (projectId: string) => `/p/${projectId}/monitoring/alerts`;

const readOnly = {
  readOnlyHint: true,
  openWorldHint: false,
  destructiveHint: false,
} as const;

const incidentIdSchema = z
  .string()
  .min(1)
  .describe("Incident id from list_monitoring_incidents.");

const incidentRowSchema = z.looseObject({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  severity: z.enum(SEVERITIES),
  status: z.enum(INCIDENT_STATUSES),
  area: z.enum(AREAS),
  detectedAt: z.string(),
  lastSeenAt: z.string(),
  assigneeUserId: z.string().nullable(),
  actionId: z.string().nullable(),
});

// ─── get_monitoring_summary ──────────────────────────────────────────────────

const summaryInput = { projectId: projectIdSchema } as const;

export const getMonitoringSummaryTool = {
  name: "get_monitoring_summary",
  config: {
    title: "Get monitoring summary",
    description:
      "Read a project's SEO monitoring status: whether monitoring is on, the SEO Health Score (0-100) with its per-area scores and what caps it, each area's key numbers with the previous value and change, whether its measurements are fresh, and the open incidents with the recommended next steps. Use list_monitoring_incidents or get_monitoring_incident for detail. Uses no credits.",
    inputSchema: summaryInput,
    outputSchema: z.looseObject({
      enabled: z.boolean(),
      health: z.looseObject({ score: z.number().nullable() }),
      areas: z.array(z.looseObject({ area: z.enum(AREAS) })),
      openIncidents: z.looseObject({
        critical: z.number(),
        warning: z.number(),
      }),
      ...optionalMetaOutputSchema,
    }),
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(
    async (args: z.infer<z.ZodObject<typeof summaryInput>>, context) => {
      const data = await DashboardService.getProjectDashboard(args.projectId);
      const openIncidents = {
        critical: data.incidents.filter((i) => i.severity === "critical")
          .length,
        warning: data.incidents.filter((i) => i.severity === "warning").length,
      };
      const areas = data.areas.map((a) => ({
        area: a.area,
        state: a.state,
        stale: a.stale,
        openIncidents: a.openIncidents,
        score: data.health.areas[a.area] ?? null,
        metrics: a.metrics,
      }));
      const lines = data.enabled
        ? [
            `Health score: ${data.health.score ?? "not measured"}${data.health.band ? ` (${data.health.band})` : ""}.`,
            data.health.capIncident
              ? `Capped at 59 by: ${data.health.capIncident.title}.`
              : null,
            `Open incidents in the top ${data.incidents.length}: ${openIncidents.critical} critical, ${openIncidents.warning} warning.`,
            ...areas.map(
              (a) =>
                `- ${a.area}: ${a.state}${a.stale ? ", no fresh measurement" : ""}, score ${a.score ?? "—"}, ${a.openIncidents} open. ${a.metrics
                  .map(
                    (m) =>
                      `${m.metric} ${m.value}${m.deltaPct !== null ? ` (${m.deltaPct > 0 ? "+" : ""}${m.deltaPct.toFixed(1)}%)` : ""}${m.lowVolume ? " low volume" : ""}`,
                  )
                  .join("; ")}`,
            ),
            data.nextSteps.fixes.length
              ? `Next steps:\n${data.nextSteps.fixes.map((f) => `- ${f.title}: ${truncatePreview(f.suggestedFix)}`).join("\n")}`
              : null,
          ]
        : [
            "Monitoring is off for this project. The user turns it on in the app; agents cannot.",
          ];
      return mcpResponse({
        text: lines.filter(Boolean).join("\n"),
        meta: buildProjectMeta(
          context,
          args.projectId,
          monitoringPath(args.projectId),
        ),
        structuredContent: {
          enabled: data.enabled,
          health: data.health,
          areas,
          openIncidents,
          nextSteps: data.nextSteps,
        },
      });
    },
  ),
};

// ─── list_monitoring_incidents ───────────────────────────────────────────────

const listInput = {
  projectId: projectIdSchema
    .optional()
    .describe("Only this project. Omit for every project in the organization."),
  severity: z.enum(SEVERITIES).optional(),
  area: z.enum(AREAS).optional(),
  status: z
    .enum(INCIDENT_STATUSES)
    .optional()
    .describe("Omit for all statuses, resolved included."),
  assignee: z
    .string()
    .min(1)
    .optional()
    .describe('A user id, "me" for the caller, or "none" for unassigned.'),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z
    .string()
    .min(1)
    .optional()
    .describe("Omit for the first page. Use only a returned nextCursor."),
} as const;

type ListArgs = z.infer<z.ZodObject<typeof listInput>>;

export const listMonitoringIncidentsTool = {
  name: "list_monitoring_incidents",
  config: {
    title: "List monitoring incidents",
    description:
      "List SEO monitoring incidents (traffic, ranking, indexation, backlink, performance and AI visibility problems found by monitoring), newest first, for one project or the whole organization. Filter by severity, area, status or assignee. Use an id with get_monitoring_incident. Uses no credits.",
    inputSchema: listInput,
    outputSchema: z.looseObject({
      incidents: z.array(incidentRowSchema),
      nextCursor: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: readOnly,
  },
  // Rows are scoped to the credential's organization; a projectId outside it
  // is refused like every other project tool.
  handler: async (args: ListArgs, context: ToolContext) => {
    const { auth } = context;
    if (
      args.projectId &&
      !(await ProjectService.getProjectForOrganization(
        auth.organizationId,
        args.projectId,
      ))
    ) {
      throw new AppError("FORBIDDEN");
    }
    const page = await IncidentWorkService.listIncidents(
      { organizationId: auth.organizationId, userId: auth.userId },
      {
        projectId: args.projectId,
        severity: args.severity ? [args.severity] : undefined,
        area: args.area ? [args.area] : undefined,
        status: args.status ? [args.status] : undefined,
        assignee: args.assignee,
        cursor: args.cursor,
        limit: args.limit,
      },
    );
    const incidents = page.items.map(({ incident, projectName }) => ({
      id: incident.id,
      projectId: incident.projectId,
      projectName,
      title: incident.title,
      severity: incident.severity,
      status: incident.status,
      area: incident.area,
      detectedAt: incident.detectedAt,
      lastSeenAt: incident.lastSeenAt,
      assigneeUserId: incident.assigneeUserId,
      actionId: incident.actionId,
    }));
    const table = incidents.length
      ? formatMcpTable(incidents, [
          { header: "ID", value: (i) => i.id },
          { header: "Project", value: (i) => i.projectName },
          { header: "Severity", value: (i) => i.severity },
          { header: "Status", value: (i) => i.status },
          { header: "Area", value: (i) => i.area },
          { header: "Title", value: (i) => i.title, format: truncatedCell(70) },
          { header: "Last seen", value: (i) => i.lastSeenAt },
        ])
      : "No incidents match.";
    return mcpResponse({
      text: `${incidents.length} incidents.${page.nextCursor ? ` Next cursor ${page.nextCursor}.` : ""}\n\n${table}`,
      meta: args.projectId
        ? buildProjectMeta(
            context.auth,
            args.projectId,
            alertsPath(args.projectId),
          )
        : {
            url: buildDashboardUrl(context.auth.baseUrl, "/monitoring/alerts"),
          },
      structuredContent: { incidents, nextCursor: page.nextCursor },
    });
  },
};

// ─── get_monitoring_incident ─────────────────────────────────────────────────

const incidentInput = {
  projectId: projectIdSchema,
  incidentId: incidentIdSchema,
} as const;

type IncidentArgs = z.infer<z.ZodObject<typeof incidentInput>>;

export const getMonitoringIncidentTool = {
  name: "get_monitoring_incident",
  config: {
    title: "Get monitoring incident",
    description:
      "Read one monitoring incident in full: the current and compared values with the comparison basis and period, the data source, evidence (URLs, metrics), the suggested fix, the linked Action and the history of every change. Uses no credits.",
    inputSchema: incidentInput,
    outputSchema: z.looseObject({
      incident: incidentRowSchema,
      evidence: z.array(z.looseObject({ label: z.string() })),
      events: z.array(z.looseObject({ kind: z.string() })),
      ...optionalMetaOutputSchema,
    }),
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(async (args: IncidentArgs, context) => {
    const { incident, evidence, events } =
      await IncidentWorkService.getIncident(
        {
          organizationId: context.auth.organizationId,
          userId: context.auth.userId,
          projectId: args.projectId,
        },
        args.incidentId,
      );
    const text = [
      `${incident.severity.toUpperCase()} · ${incident.area} · ${incident.status}: ${incident.title}`,
      incident.description,
      `Current ${incident.currentValue ?? "—"} vs ${incident.baselineValue ?? "—"} (${incident.comparison}${incident.comparisonStart ? `, ${incident.comparisonStart} to ${incident.comparisonEnd}` : ""}). Source: ${incident.source}.`,
      evidence.length
        ? `Evidence:\n${evidence.map((e) => `- ${e.label}: ${e.href ?? e.valueText}`).join("\n")}`
        : null,
      `Suggested fix: ${incident.suggestedFix}`,
      incident.actionId ? `Linked action: ${incident.actionId}.` : null,
    ];
    return mcpResponse({
      text: text.filter(Boolean).join("\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        alertsPath(args.projectId),
        {
          incident: `${args.projectId}:${incident.id}`,
        },
      ),
      structuredContent: { incident, evidence, events },
    });
  }),
};

// ─── get_backlink_changes ────────────────────────────────────────────────────

const changesInput = {
  projectId: projectIdSchema,
  kind: z.enum(BACKLINK_CHANGE_KINDS).optional(),
  domain: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .optional()
    .describe("Only changes from this referring domain."),
  since: z.iso
    .datetime()
    .optional()
    .describe("ISO timestamp; only changes detected at or after it."),
  limit: z.number().int().min(1).max(100).default(50),
} as const;

export const getBacklinkChangesTool = {
  name: "get_backlink_changes",
  config: {
    title: "Get backlink changes",
    description:
      "List the backlink changes monitoring detected for a project, newest first: new and lost links and referring domains, anchor, target and follow changes, broken links and spam spikes, with the domain's mark (watched, important, excluded). Uses no credits.",
    inputSchema: changesInput,
    outputSchema: z.looseObject({
      changes: z.array(
        z.looseObject({
          id: z.string(),
          kind: z.enum(BACKLINK_CHANGE_KINDS),
          detectedAt: z.string(),
          domain: z.string().nullable(),
        }),
      ),
      ...optionalMetaOutputSchema,
    }),
    annotations: readOnly,
  },
  handler: withMcpProjectAuth(
    async (args: z.infer<z.ZodObject<typeof changesInput>>, context) => {
      const page = await BacklinkChangeService.listChanges(args.projectId, {
        kind: args.kind ? [args.kind] : undefined,
        domain: args.domain,
        from: args.since,
        limit: args.limit,
      });
      const table = page.items.length
        ? formatMcpTable(page.items, [
            { header: "Detected", value: (c) => c.detectedAt },
            { header: "Kind", value: (c) => c.kind },
            { header: "Domain", value: (c) => c.domain },
            { header: "Mark", value: (c) => c.mark },
            {
              header: "Source",
              value: (c) => c.sourceUrl,
              format: truncatedCell(60),
            },
            {
              header: "Target",
              value: (c) => c.targetUrl,
              format: truncatedCell(60),
            },
          ])
        : "No backlink changes match.";
      return mcpResponse({
        text: `${page.items.length} changes.\n\n${table}`,
        meta: buildProjectMeta(
          context,
          args.projectId,
          `${monitoringPath(args.projectId)}/backlinks`,
        ),
        structuredContent: { changes: page.items },
      });
    },
  ),
};

// ─── update_monitoring_incident ──────────────────────────────────────────────

const updateInput = {
  projectId: projectIdSchema,
  incidentId: incidentIdSchema,
  status: z
    .enum(INCIDENT_STATUSES)
    .optional()
    .describe(
      "acknowledged, in_progress, or resolved to close it by hand. A resolved incident cannot change.",
    ),
  assigneeUserId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe("A member's user id, or null to unassign."),
  mutedUntil: z.iso
    .datetime()
    .nullable()
    .optional()
    .describe("ISO timestamp to mute notifications until, or null to unmute."),
} as const;

export const updateMonitoringIncidentTool = {
  name: "update_monitoring_incident",
  config: {
    title: "Update monitoring incident",
    description:
      "Change a monitoring incident's status, assignee or mute. Every change is recorded in the incident's history. Closing by hand does not stop monitoring from opening it again if the problem is still measured. Uses no credits.",
    inputSchema: updateInput,
    outputSchema: z.looseObject({
      incident: incidentRowSchema,
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(
    async (args: z.infer<z.ZodObject<typeof updateInput>>, context) => {
      const { projectId, ...input } = args;
      const incident = await IncidentWorkService.updateIncident(
        {
          organizationId: context.auth.organizationId,
          userId: context.auth.userId,
          projectId,
        },
        input,
      );
      return mcpResponse({
        text: `Incident ${incident.id} is ${incident.status}${incident.assigneeUserId ? `, assigned to ${incident.assigneeUserId}` : ""}${incident.mutedUntil ? `, muted until ${incident.mutedUntil}` : ""}.`,
        meta: buildProjectMeta(context, projectId, alertsPath(projectId), {
          incident: `${projectId}:${incident.id}`,
        }),
        structuredContent: { incident },
      });
    },
  ),
};

// ─── create_action_from_incident ─────────────────────────────────────────────

export const createActionFromIncidentTool = {
  name: "create_action_from_incident",
  config: {
    title: "Create action from incident",
    description:
      "Turn a monitoring incident into a growth Action prefilled with its title, description, suggested fix, page and evidence, and move the incident to in progress. An incident has at most one Action: calling again returns the existing one with alreadyExists true. Finishing the Action does not close the incident; the next measurement does. Uses no credits.",
    inputSchema: incidentInput,
    outputSchema: z.looseObject({
      actionId: z.string(),
      alreadyExists: z.boolean(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(async (args: IncidentArgs, context) => {
    const result = await IncidentWorkService.createActionFromIncident(
      {
        organizationId: context.auth.organizationId,
        userId: context.auth.userId,
        projectId: args.projectId,
      },
      args.incidentId,
      mcpActor(context.auth),
    );
    return mcpResponse({
      text: result.alreadyExists
        ? `This incident already has action ${result.actionId}.`
        : `Created action ${result.actionId}. Read it with get_action.`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        `/p/${args.projectId}/actions`,
        {
          tab: "tasks",
          actionId: result.actionId,
        },
      ),
      structuredContent: {
        actionId: result.actionId,
        alreadyExists: result.alreadyExists ?? false,
      },
    });
  }),
};
