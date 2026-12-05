import { z } from "zod";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { formatCount } from "@/shared/format";
import { REPORT_MAX_MARKDOWN_CHARS } from "@/types/schemas/reports";
import {
  saveAndRespond,
  saveInputSchema,
  saveOutputSchema,
} from "./report-tools";

// Not registered on the public MCP server: only SAM saves Markdown reports.
const saveMarkdownInputSchema = {
  projectId: saveInputSchema.projectId,
  title: saveInputSchema.title,
  summary: saveInputSchema.summary,
  markdown: z
    .string()
    .min(1)
    .max(REPORT_MAX_MARKDOWN_CHARS)
    .describe(
      `The complete report in Markdown, following the skill's output format. It is rendered to a styled HTML report and kept as a downloadable .md file. Max ${formatCount(REPORT_MAX_MARKDOWN_CHARS)} characters.`,
    ),
  reportId: saveInputSchema.reportId,
  skill: saveInputSchema.skill,
  websiteAuditId: saveInputSchema.websiteAuditId,
} as const;

export const saveMarkdownReportTool = {
  name: "save_report",
  config: {
    title: "Save report",
    description:
      "Save a finished Markdown report to a project, where anyone in the workspace can read, print and download it. Call list_reports first and pass the matching reportId to replace that report instead of creating a near-duplicate; a save whose title already exists in the project is refused. Replacing a report preserves its sharing setting. Uses no credits.",
    inputSchema: saveMarkdownInputSchema,
    outputSchema: saveOutputSchema.extend({ markdownUrl: z.string() }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      // A save with a reportId overwrites the stored document, with no undo.
      destructiveHint: true,
    },
  },
  handler: withMcpProjectAuth(
    async (
      args: z.infer<z.ZodObject<typeof saveMarkdownInputSchema>>,
      context,
    ) => saveAndRespond(args, context),
  ),
};
