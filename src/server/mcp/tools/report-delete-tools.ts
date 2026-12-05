import { z } from "zod";
import { ReportService } from "@/server/features/reports/services/ReportService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";

const deleteInputSchema = {
  projectId: projectIdSchema,
  reportId: z
    .string()
    .min(1)
    .describe("Report id from list_reports or save_report."),
} as const;

export const deleteReportTool = {
  name: "delete_report",
  config: {
    title: "Delete report",
    description:
      "Permanently delete one saved report and make its shared link unavailable. Site audits, templates, and project context are kept. Uses no credits. Call list_reports to find the exact reportId.",
    inputSchema: deleteInputSchema,
    outputSchema: z.looseObject({
      reportId: z.string(),
      deleted: z.literal(true),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: true,
    },
  },
  handler: withMcpProjectAuth(
    async (args: z.infer<z.ZodObject<typeof deleteInputSchema>>, context) => {
      await ReportService.deleteReport(args.projectId, args.reportId);
      return mcpResponse({
        text: `Deleted report ${args.reportId}.`,
        meta: buildProjectMeta(
          context,
          args.projectId,
          `/p/${args.projectId}/reports`,
        ),
        structuredContent: { reportId: args.reportId, deleted: true as const },
      });
    },
  ),
};
