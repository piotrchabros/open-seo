import { z } from "zod";
import { WebsiteAuditService } from "@/server/features/website-audit/services/WebsiteAuditService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { siteAuditRefusalText } from "@/server/mcp/tools/site-audit-tools";
import { websiteAuditStartInputSchema } from "@/types/schemas/websiteAudit";

// ─── start_website_audit ─────────────────────────────────────────────────────

const startInputSchema = {
  projectId: projectIdSchema,
  ...websiteAuditStartInputSchema.shape,
} as const;

type StartArgs = z.infer<z.ZodObject<typeof startInputSchema>>;

export const startWebsiteAuditTool = {
  name: "start_website_audit",
  config: {
    title: "Start website audit",
    description:
      "Audit a whole website in one call: starts a site crawl (with Lighthouse) and an AI readiness check, and looks up the site's organic visibility (traffic, ranked keywords, competitors, backlinks, keyword opportunities for seedKeywords). Works for the project's own site or any prospect's site via url. AI visibility (brand mentions in ChatGPT and Google AI Overviews) is off unless includeAiVisibility is true: it is the most expensive part and needs a paid plan. Costs credits. Without maxCostUsd it only returns a free estimate with a cost breakdown and starts nothing. After the user confirms the price, call again with the same inputs and maxCostUsd set to the estimate's providerUsd; a refusal means the cost rose, so call again without it. The crawl and readiness check run in the background: poll get_audit_status until they finish, then read the report digest with get_website_audit.",
    inputSchema: startInputSchema,
    outputSchema: z.looseObject({
      started: z.boolean(),
      estimate: z
        .looseObject({
          providerUsd: z.number(),
          credits: z.number().nullable(),
          parts: z.array(z.looseObject({ label: z.string(), usd: z.number() })),
          notes: z.array(z.string()),
        })
        .nullable(),
      result: z
        .looseObject({
          url: z.string(),
          siteAuditId: z.string(),
          readinessAuditId: z.string().nullable(),
          maxPages: z.number(),
          errors: z.array(
            z.looseObject({ section: z.string(), message: z.string() }),
          ),
        })
        .nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: StartArgs, context) => {
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/audit`,
    );
    const { billing, project } = context;

    if (args.maxCostUsd === undefined) {
      const estimate = await WebsiteAuditService.estimate(args, {
        billing,
        project,
      });
      const credits =
        estimate.credits !== null
          ? `${estimate.credits} credits`
          : "no credits";
      const parts = estimate.parts
        .map((part) => `\n- ${part.label}: $${part.usd}`)
        .join("");
      const notes = estimate.notes.map((note) => `\n- ${note}`).join("");
      return mcpResponse({
        text: `Estimate: ${credits} (up to $${estimate.providerUsd}). Nothing started.${parts ? `\n\nBreakdown:${parts}` : ""}${notes ? `\n\nNotes:${notes}` : ""}\n\nCall again with the same inputs and maxCostUsd=${estimate.providerUsd} after the user confirms.`,
        meta,
        structuredContent: { started: false, estimate, result: null },
      });
    }

    try {
      const result = await WebsiteAuditService.start(args, {
        billing,
        project,
        actorUserId: context.auth.userId,
      });
      const failed = result.errors.length
        ? `\n\nSome lookups failed: ${result.errors.map((e) => `${e.section} (${e.message})`).join("; ")}.`
        : "";
      return mcpResponse({
        text: `Started website audit of ${result.url}: crawl ${result.siteAuditId} (up to ${result.maxPages} pages)${result.readinessAuditId ? `, AI readiness check ${result.readinessAuditId}` : ""}. Poll get_audit_status until the crawl finishes, then call get_website_audit.${failed}`,
        meta,
        structuredContent: { started: true, estimate: null, result },
      });
    } catch (error) {
      const refusalText = siteAuditRefusalText(
        error,
        args.renderJavaScript ?? false,
      );
      if (refusalText)
        return mcpResponse({
          text: refusalText,
          meta,
          structuredContent: { started: false, estimate: null, result: null },
        });
      throw error;
    }
  }),
};

// ─── get_website_audit ───────────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  siteAuditId: z
    .string()
    .min(1)
    .optional()
    .describe("Crawl id from start_website_audit. Omit for the latest audit."),
  readinessAuditId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "AI readiness check id from start_website_audit. Omit for the latest check.",
    ),
  language: z
    .string()
    .min(2)
    .max(10)
    .optional()
    .describe(
      "Language of the fix texts, for example pl or en. Defaults to the project's language.",
    ),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

export const getWebsiteAuditTool = {
  name: "get_website_audit",
  config: {
    title: "Get website audit",
    description:
      "Read the website audit digest: crawl results and top issues with how to fix them, Lighthouse and Core Web Vitals medians, AI readiness checks and fixes, and a checked sample of articles. Free. While the crawl or readiness check is still running it returns state running with progress instead: wait with get_audit_status and call again. Organic visibility and AI visibility numbers come from start_website_audit's result, not from this tool.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      siteAuditId: z.string(),
      readinessAuditId: z.string().nullable(),
      url: z.string(),
      state: z.enum(["running", "ready"]),
      progress: z.string().nullable(),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  handler: withMcpProjectAuth(async (args: GetArgs, context) => {
    const digest = await WebsiteAuditService.getDigest({
      projectId: args.projectId,
      organizationId: context.auth.organizationId,
      siteAuditId: args.siteAuditId,
      readinessAuditId: args.readinessAuditId,
      language: args.language ?? context.project.languageCode,
    });
    const meta = buildProjectMeta(
      context,
      args.projectId,
      `/p/${args.projectId}/audit/${digest.siteAuditId}`,
    );
    const text =
      digest.state === "running"
        ? `The audit is still running: ${digest.progress ?? "in progress"} Wait with get_audit_status (crawl ${digest.siteAuditId}), then call get_website_audit again.`
        : `The audit is finished. A status summary is not the deliverable: when this audit was started for a report (the prospect-audit skill), write the report now and save it before replying.\n${JSON.stringify(digest)}`;
    return mcpResponse({ text, meta, structuredContent: digest });
  }),
};
