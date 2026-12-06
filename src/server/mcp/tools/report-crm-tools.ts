import { z } from "zod";
import { ReportCrmService } from "@/server/features/reports/services/ReportCrmService";
import { mcpResponse } from "@/server/mcp/formatters";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";

// Not registered on the public MCP server: only SAM sends reports to the CRM,
// after the user approves the call. Registered only when the CRM is configured.
const sendReportToCrmInputSchema = {
  projectId: z.string().min(1),
  reportId: z.string().min(1).describe("The report's id, from list_reports."),
  crmUrl: z
    .string()
    .min(1)
    .max(2048)
    .describe(
      "The link the user pasted to a deal, lead, contact or account in the CRM.",
    ),
} as const;

export const sendReportToCrmTool = {
  name: "send_report_to_crm",
  config: {
    title: "Send report to CRM",
    description:
      "Send a saved Markdown report to the company CRM. The CRM attaches it to a deal, lead, contact or account and makes a branded PDF. crmUrl must be a link the user gave you in this chat to that record. If you don't have one, ask the user for the link to the deal, lead, contact or account in the CRM and wait. Never guess a link, build one or reuse one from another report. Sending the same report to the same record again adds a new version. The user approves the call before it runs. Uses no credits.",
    inputSchema: sendReportToCrmInputSchema,
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(
    async (
      args: z.infer<z.ZodObject<typeof sendReportToCrmInputSchema>>,
      context,
    ) => {
      const result = await ReportCrmService.sendReportToCrm({
        projectId: args.projectId,
        projectDomain: context.project.domain ?? null,
        projectLanguageCode: context.project.languageCode,
        reportId: args.reportId,
        crmUrl: args.crmUrl,
        via: "ai_agent",
        userId: context.auth.userId,
        userEmail: context.auth.userEmail,
        organizationId: context.auth.organizationId,
        baseUrl: context.baseUrl,
      });
      if (!result.ok) {
        return mcpResponse({
          text: `The CRM didn't accept the report: ${result.error.message}`,
          structuredContent: { sent: false, error: result.error },
        });
      }
      const { delivery } = result;
      const pdf =
        delivery.pdfStatus === "ready" && delivery.pdfUrl
          ? `ready ${delivery.pdfUrl}`
          : delivery.pdfStatus;
      return mcpResponse({
        text: `Sent the report to the CRM (${delivery.entityType}, version ${delivery.version}): ${delivery.crmUrl}. PDF: ${pdf}.`,
        structuredContent: {
          sent: true,
          crmUrl: delivery.crmUrl,
          version: delivery.version,
          pdfStatus: delivery.pdfStatus,
          pdfUrl: delivery.pdfUrl,
        },
      });
    },
  ),
};
