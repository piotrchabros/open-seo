import { z } from "zod";
import { AppError } from "@/server/lib/errors";
import { SchemaMarkupService } from "@/server/features/schema-markup/services/SchemaMarkupService";
import { mcpActor } from "@/server/mcp/action-actor";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  SCHEMA_GENERATABLE_TYPES,
  SCHEMA_OPEN_STAGES,
  SCHEMA_REASON_TEXT,
  schemaCheckModeSchema,
  schemaRecommendationInputSchema,
  schemaUrlSchema,
} from "@/types/schemas/schemaMarkup";

const schemaPath = (projectId: string) => `/p/${projectId}/schema`;

// ─── check_schema_markup ─────────────────────────────────────────────────────

const checkInputSchema = {
  projectId: projectIdSchema,
  mode: schemaCheckModeSchema.describe(
    '"page" checks only the given URL. "site" checks the given URL and other pages found on the site.',
  ),
  url: schemaUrlSchema.describe("Absolute URL of the page or site root."),
} as const;

type CheckArgs = z.infer<z.ZodObject<typeof checkInputSchema>>;

export const checkSchemaMarkupTool = {
  name: "check_schema_markup",
  config: {
    title: "Check schema markup",
    description:
      "Fetch a page or a whole site and check its JSON-LD schema markup for missing or incomplete Organization, WebSite and BreadcrumbList types and for critical issues in existing markup. Site mode uses the organization's monthly page allowance (unreachable pages are refunded); page mode is free. A URL on a private or blocked host is recorded as unreachable and uses no allowance. The check runs in the background: poll get_schema_recommendations until latestCheck.status is completed or failed.",
    inputSchema: checkInputSchema,
    outputSchema: z.looseObject({
      checkId: z.string(),
      status: z.literal("queued"),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: CheckArgs, context) => {
    const { checkId } = await SchemaMarkupService.startCheck({
      customer: { ...context.billing, projectId: args.projectId },
      mode: args.mode,
      url: args.url,
    });
    return mcpResponse({
      text: `Started schema markup check ${checkId} (${args.mode} mode). Poll get_schema_recommendations until the latest check is completed.`,
      meta: buildProjectMeta(
        context,
        args.projectId,
        schemaPath(args.projectId),
      ),
      structuredContent: { checkId, status: "queued" as const },
    });
  }),
};

// ─── get_schema_recommendations ──────────────────────────────────────────────

const recommendationsInputSchema = { projectId: projectIdSchema } as const;

type RecommendationsArgs = z.infer<
  z.ZodObject<typeof recommendationsInputSchema>
>;

export const getSchemaRecommendationsTool = {
  name: "get_schema_recommendations",
  config: {
    title: "Get schema recommendations",
    description:
      "Get the project's open schema markup recommendations (what to generate, deploy or re-check, with priority and reason) and the latest check's per-page types and issues. Use after check_schema_markup, then pass a recommendation id to generate_schema_markup. Uses no allowance.",
    inputSchema: recommendationsInputSchema,
    outputSchema: z.looseObject({
      recommendations: z.array(
        z.looseObject({
          id: z.string(),
          schemaType: z.string(),
          stage: z.string(),
          priority: z.number(),
        }),
      ),
      latestCheck: z
        .looseObject({
          id: z.string(),
          status: z.enum(["queued", "running", "completed", "failed"]),
        })
        .nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: RecommendationsArgs, context) => {
    const overview = await SchemaMarkupService.getOverview({
      projectId: args.projectId,
      organizationId: context.billing.organizationId,
    });
    const recommendations = overview.recommendations.filter((r) =>
      SCHEMA_OPEN_STAGES.some((stage) => stage === r.stage),
    );
    const latestCheck = overview.latestCheck;
    const meta = buildProjectMeta(
      context,
      args.projectId,
      schemaPath(args.projectId),
    );
    const recsText =
      recommendations.length > 0
        ? formatMcpTable(recommendations, [
            { header: "ID", value: (r) => r.id },
            { header: "Type", value: (r) => r.schemaType },
            { header: "Stage", value: (r) => r.stage },
            { header: "Priority", value: (r) => r.priority },
            {
              header: "Page",
              value: (r) => r.pageUrl ?? "whole site",
              format: truncatedCell(80),
            },
            {
              header: "Why",
              value: (r) => SCHEMA_REASON_TEXT[r.reasonKey],
              format: truncatedCell(120),
            },
          ])
        : "No open schema recommendations.";
    const checkText = latestCheck
      ? [
          `Latest check ${latestCheck.id} (${latestCheck.mode}, ${latestCheck.rootUrl}): ${latestCheck.status}.`,
          ...(latestCheck.pages.length > 0
            ? [
                formatMcpTable(latestCheck.pages, [
                  {
                    header: "URL",
                    value: (p) => p.url,
                    format: truncatedCell(80),
                  },
                  { header: "Status", value: (p) => p.status },
                  {
                    header: "Types",
                    value: (p) => p.types.join(", ") || "none",
                  },
                  { header: "Issues", value: (p) => p.issues.length },
                ]),
              ]
            : []),
        ].join("\n")
      : "No schema checks yet. Start one with check_schema_markup.";
    return mcpResponse({
      text: [recsText, checkText].join("\n\n"),
      meta,
      structuredContent: { recommendations, latestCheck },
    });
  }),
};

// ─── generate_schema_markup ──────────────────────────────────────────────────

const generateInputSchema = {
  projectId: projectIdSchema,
  recommendationId: z
    .string()
    .min(1)
    .optional()
    .describe("Recommendation id from get_schema_recommendations."),
  type: z
    .enum(SCHEMA_GENERATABLE_TYPES)
    .optional()
    .describe("Schema type to generate without a recommendation."),
  url: schemaUrlSchema
    .optional()
    .describe(
      "Page the markup is for, used with type. Defaults to the project's website.",
    ),
} as const;

type GenerateArgs = z.infer<z.ZodObject<typeof generateInputSchema>>;

export const generateSchemaMarkupTool = {
  name: "generate_schema_markup",
  config: {
    title: "Generate schema markup",
    description:
      "Generate ready-to-paste JSON-LD (a script tag) plus deployment instructions. Pass exactly one of recommendationId (from get_schema_recommendations) or type (Organization, WebSite, BreadcrumbList, FAQPage or Article) with an optional url. Uses the project profile and page content; no allowance.",
    inputSchema: generateInputSchema,
    outputSchema: z.looseObject({
      markup: z.string(),
      instructions: z.array(z.string()),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(async (args: GenerateArgs, context) => {
    const { projectId, recommendationId, type, url } = args;
    if (!recommendationId === !type) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Provide exactly one of recommendationId or type.",
      );
    }
    const generated = recommendationId
      ? await SchemaMarkupService.generateMarkup({
          projectId,
          recommendationId,
        })
      : await SchemaMarkupService.generateForType({
          projectId,
          type: type!,
          url,
        });
    return mcpResponse({
      text: [
        generated.markup,
        "Instructions:",
        ...generated.instructions.map((line) => `- ${line}`),
      ].join("\n"),
      meta: buildProjectMeta(context, projectId, schemaPath(projectId)),
      structuredContent: generated,
    });
  }),
};

// ─── mark_schema_deployed / dismiss_schema_recommendation ────────────────────

const recommendationActionInputSchema = {
  projectId: projectIdSchema,
  recommendationId:
    schemaRecommendationInputSchema.shape.recommendationId.describe(
      "Id of a recommendation in the deploy stage, from get_schema_recommendations.",
    ),
} as const;

const dismissInputSchema = {
  projectId: projectIdSchema,
  recommendationId:
    schemaRecommendationInputSchema.shape.recommendationId.describe(
      "Id of an open recommendation (generate, deploy or re-check stage), from get_schema_recommendations.",
    ),
} as const;

type RecommendationActionArgs = z.infer<
  z.ZodObject<typeof recommendationActionInputSchema>
>;

export const markSchemaDeployedTool = {
  name: "mark_schema_deployed",
  config: {
    title: "Mark schema markup deployed",
    description:
      "Mark a recommendation's markup as deployed on the site and start a free page re-check to confirm it. Uses no allowance.",
    inputSchema: recommendationActionInputSchema,
    outputSchema: z.looseObject({
      recommendationId: z.string(),
      stage: z.literal("recheck"),
      checkId: z.string(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(
    async (args: RecommendationActionArgs, context) => {
      const { projectId, recommendationId } = args;
      const { checkId } = await SchemaMarkupService.markDeployed({
        customer: { ...context.billing, projectId },
        recommendationId,
        actor: mcpActor(context.auth),
      });
      return mcpResponse({
        text: `Moved to re-check and started page check ${checkId}. Poll get_schema_recommendations until the latest check completes.`,
        meta: buildProjectMeta(context, projectId, schemaPath(projectId)),
        structuredContent: {
          recommendationId,
          stage: "recheck" as const,
          checkId,
        },
      });
    },
  ),
};

export const dismissSchemaRecommendationTool = {
  name: "dismiss_schema_recommendation",
  config: {
    title: "Dismiss schema recommendation",
    description:
      "Dismiss an open schema markup recommendation so it no longer appears in get_schema_recommendations. Uses no allowance.",
    inputSchema: dismissInputSchema,
    outputSchema: z.looseObject({
      recommendationId: z.string(),
      stage: z.literal("dismissed"),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(
    async (args: RecommendationActionArgs, context) => {
      const { projectId, recommendationId } = args;
      await SchemaMarkupService.dismiss({
        projectId,
        recommendationId,
        actor: mcpActor(context.auth),
      });
      return mcpResponse({
        text: `Dismissed schema recommendation ${recommendationId}.`,
        meta: buildProjectMeta(context, projectId, schemaPath(projectId)),
        structuredContent: {
          recommendationId,
          stage: "dismissed" as const,
        },
      });
    },
  ),
};
