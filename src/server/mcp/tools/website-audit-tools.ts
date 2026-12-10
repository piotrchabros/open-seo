import { z } from "zod";
import { WebsiteAuditService } from "@/server/features/website-audit/services/WebsiteAuditService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { siteAuditRefusalText } from "@/server/mcp/tools/site-audit-tools";
import { aiEngineList } from "@/shared/ai-visibility";
import type { ContextAuthor } from "@/types/schemas/projectContext";
import {
  WEBSITE_AUDIT_PARTS,
  websiteAuditStartInputSchema,
} from "@/types/schemas/websiteAudit";
import type { WebsiteAuditAiStart } from "@/types/schemas/websiteAuditVisibility";

// ─── start_website_audit ─────────────────────────────────────────────────────

const startInputSchema = {
  projectId: projectIdSchema,
  ...websiteAuditStartInputSchema.shape,
} as const;

type StartArgs = z.infer<z.ZodObject<typeof startInputSchema>>;

function aiVisibilityLine(ai: WebsiteAuditAiStart | null): string {
  if (!ai) return "";
  if (ai.status !== "started")
    return `\n\nAI visibility ${ai.status === "failed" ? "failed" : "was skipped"}: ${ai.note ?? "no reason given"}`;
  const checking = `\n\nAI visibility: checking ${ai.prompts.length} prompts once in ${aiEngineList(ai.engines)} (run ${ai.runId})${ai.brandAnalysisPlanned ? ", then a brand analysis" : ""}.`;
  return ai.note
    ? `${checking} ${ai.note}`
    : `${checking} The prompts are saved as a paused tracker: no weekly checks run until the user turns them on.`;
}

/**
 * SAM starts audits through this exact tool (adapted in samChatTools); the
 * author it records on competitors it adds to the project context is the one
 * difference between the two callers.
 */
export function buildStartWebsiteAuditTool(author: ContextAuthor) {
  return {
    name: "start_website_audit",
    config: {
      title: "Start website audit",
      description:
        "Audit a whole website in one call: starts a site crawl (with Lighthouse) and an AI readiness check, and looks up the site's organic visibility (traffic, ranked keywords, competitors, backlinks, keyword opportunities for seedKeywords). Works for the project's own site or any prospect's site via url. By default also writes up to 10 buyer prompts and checks them once in ChatGPT, Google AI Overviews and Google AI Mode, then runs a brand analysis; the prompts are saved as a paused AI visibility tracker (no weekly checks). Costs credits. Without maxCostUsd it only returns a free estimate with a cost breakdown and starts nothing. After the user confirms the price, call again with the same inputs and maxCostUsd set to the estimate's providerUsd; a refusal means the cost rose, so call again without it. Results are stored: the crawl and readiness check run in the background, so poll get_audit_status until they finish, then read them with get_website_audit and the returned websiteAuditId.",
      inputSchema: startInputSchema,
      outputSchema: z.looseObject({
        started: z.boolean(),
        estimate: z
          .looseObject({
            providerUsd: z.number(),
            credits: z.number().nullable(),
            parts: z.array(
              z.looseObject({
                label: z.string(),
                usd: z.number(),
                billedAsUsed: z.literal(true).optional(),
              }),
            ),
            notes: z.array(z.string()),
          })
          .nullable(),
        result: z
          .looseObject({
            websiteAuditId: z.string(),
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
          .map(
            (part) =>
              `\n- ${part.label}: ${part.billedAsUsed ? `about $${part.usd}, billed as used (not in maxCostUsd)` : `$${part.usd}`}`,
          )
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
          author,
        });
        const failed = result.errors.length
          ? `\n\nSome lookups failed: ${result.errors.map((e) => `${e.section} (${e.message})`).join("; ")}.`
          : "";
        return mcpResponse({
          text: `Started website audit ${result.websiteAuditId} of ${result.url}: crawl ${result.siteAuditId} (up to ${result.maxPages} pages)${result.readinessAuditId ? `, AI readiness check ${result.readinessAuditId}` : ""}. Poll get_audit_status until the crawl finishes, then call get_website_audit with websiteAuditId ${result.websiteAuditId}.${aiVisibilityLine(result.visibility.aiVisibility)}${failed}`,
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
}

export const startWebsiteAuditTool = buildStartWebsiteAuditTool("mcp");

// ─── get_website_audit ───────────────────────────────────────────────────────

const getInputSchema = {
  projectId: projectIdSchema,
  websiteAuditId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Website audit id from start_website_audit or list_site_audits. Preferred over siteAuditId; omit both for the latest audit.",
    ),
  part: z
    .enum(WEBSITE_AUDIT_PARTS)
    .default("summary")
    .describe(
      "summary: crawl results, top issues, Core Web Vitals medians, AI readiness, checked service and article pages, content-structure counts, security. details: per-page Core Web Vitals, images, content pages, accessibility and example pages per issue, each with a fix. visibility: organic visibility, AI answers for the generated prompts, Prompt Intelligence and Brand Analysis; state running until the AI check and brand analysis finish. pages: every indexable page's content structure (H1 count and text, H2/H3, heading skips, question headings, FAQ section, FAQPage markup), 100 per call; pass offset=nextOffset for more. architecture: internal links (links from other pages per page, click depth, pages with traffic and few links) and cannibalization (groups of pages competing for one phrase). findings: the report's list of findings by severity, counted once, with the summary line; copy its rows and counts as they are. Read all six for a report.",
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      "Part pages only: first row to return; use nextOffset from the previous call. Default 0.",
    ),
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
      "Language of the summary's fix texts, for example pl or en. Defaults to the project's language.",
    ),
} as const;

type GetArgs = z.infer<z.ZodObject<typeof getInputSchema>>;

async function readPart(
  args: GetArgs,
  organizationId: string,
  language: string,
) {
  const input = {
    projectId: args.projectId,
    organizationId,
    websiteAuditId: args.websiteAuditId,
    siteAuditId: args.siteAuditId,
    readinessAuditId: args.readinessAuditId,
  };
  if (args.part === "visibility") {
    const visibility = await WebsiteAuditService.getVisibility(input);
    return {
      data: visibility,
      path: visibility.aiVisibility?.appPath ?? `/p/${args.projectId}/audit`,
      running: `AI visibility is still being checked: ${visibility.progress ?? "in progress"} Call get_website_audit with part visibility again in a minute or two.`,
    };
  }
  if (args.part === "findings") {
    const findings = await WebsiteAuditService.getFindings({
      ...input,
      language,
    });
    return {
      data: findings,
      path: `/p/${args.projectId}/audit/${findings.siteAuditId}`,
      running: `The audit is still running: ${findings.progress ?? "in progress"} Wait, then call get_website_audit with part findings again.`,
    };
  }
  if (args.part === "architecture") {
    const architecture = await WebsiteAuditService.getArchitecture(input);
    return {
      data: architecture,
      path: `/p/${args.projectId}/audit/${architecture.siteAuditId}`,
      running: `The audit is still running: ${architecture.progress ?? "in progress"} Wait with get_audit_status (crawl ${architecture.siteAuditId}), then call get_website_audit with part architecture again.`,
    };
  }
  if (args.part === "pages") {
    const pages = await WebsiteAuditService.getPages({
      ...input,
      offset: args.offset ?? 0,
    });
    return {
      data: pages,
      path: `/p/${args.projectId}/audit/${pages.siteAuditId}`,
      running: `The audit is still running: ${pages.progress ?? "in progress"} Wait with get_audit_status (crawl ${pages.siteAuditId}), then call get_website_audit with part pages again.`,
    };
  }
  const data =
    args.part === "details"
      ? await WebsiteAuditService.getDetails(input)
      : await WebsiteAuditService.getDigest({ ...input, language });
  return {
    data,
    path: `/p/${args.projectId}/audit/${data.siteAuditId}`,
    running: `The audit is still running: ${data.progress ?? "in progress"} Wait with get_audit_status (crawl ${data.siteAuditId}), then call get_website_audit again.`,
  };
}

const READY_TEXT: Record<GetArgs["part"], string> = {
  summary:
    'Website audit summary. Also read part "details", part "visibility", part "pages", part "architecture" and part "findings". A status summary is not the deliverable: when this audit was started for a report (the prospect-audit skill), write the report now and save it with the websiteAuditId before replying.',
  details: "Website audit details: per-page and per-item findings with fixes.",
  visibility:
    "Website audit visibility: organic visibility, AI answers, Prompt Intelligence and Brand Analysis. A null section has a note saying why; leave it out of the report.",
  pages:
    "Website audit pages: each page's content structure, problems first. Fixes are given once in fixes. When nextOffset is not null, call again with offset=nextOffset for more rows.",
  architecture:
    'Website audit architecture: internal links between the crawled pages and groups of pages competing for one search phrase. internalLinking.counted false means the links were not counted; write "nie sprawdzano", not zero.',
  findings:
    "Website audit findings: section 1.2 of the report. Copy `line` above the table, one table row per entry of `rows` in this order (label, area, problem, occurrences), and `counts` into the front matter's findings. Do not add, merge or recount rows.",
};

export const getWebsiteAuditTool = {
  name: "get_website_audit",
  config: {
    title: "Get website audit",
    description:
      "Read a stored website audit, one part at a time: summary (crawl, top issues with fixes, Lighthouse and Core Web Vitals medians, AI readiness, checked service and article pages with their focus keyphrase, content-structure counts, security), details (per-page findings with fixes), visibility (organic visibility, the backlink profile with referring domains, link texts and competitor comparison, the one-off AI answers check, Prompt Intelligence and Brand Analysis) pages (every page's content structure, 100 per call, paged with offset), architecture (internal links, click depth and cannibalization) or findings (the report's findings by severity, counted once). Free: reads only what the audit stored and never starts paid work. While a part is still running it returns state running with progress and says what to wait for; call again then.",
    inputSchema: getInputSchema,
    outputSchema: z.looseObject({
      websiteAuditId: z.string().nullable().optional(),
      siteAuditId: z.string().optional(),
      state: z.enum(["running", "ready"]),
      progress: z.string().nullable(),
      nextOffset: z.number().nullable().optional(),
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
    const { data, path, running } = await readPart(
      args,
      context.auth.organizationId,
      args.language ?? context.project.languageCode,
    );
    const text =
      data.state === "running"
        ? running
        : `${READY_TEXT[args.part]}\n${JSON.stringify(data)}`;
    return mcpResponse({
      text,
      meta: buildProjectMeta(context, args.projectId, path),
      structuredContent: data,
    });
  }),
};
