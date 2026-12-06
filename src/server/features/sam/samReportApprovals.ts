import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { getCrmConfig } from "@/server/features/reports/crmConfig";
import { ReportRepository } from "@/server/features/reports/repositories/ReportRepository";
import { quoteWebsiteAudit } from "@/server/features/website-audit/services/websiteAuditQuote";
import { AppError } from "@/server/lib/errors";
import { sendReportToCrmTool } from "@/server/mcp/tools/report-crm-tools";
import { saveMarkdownReportTool } from "@/server/mcp/tools/report-markdown-tools";
import { startWebsiteAuditTool } from "@/server/mcp/tools/website-audit-tools";
import { aiEngineList } from "@/shared/ai-visibility";
import { creditsForProviderUsd } from "@/shared/billing";
import { parseCrmTargetUrl } from "@/shared/crm-target";
import type { SamToolApproval } from "@/types/schemas/samApprovals";
import {
  type ApprovalArgs,
  FREE,
  ESTIMATE_CHANGED,
  parseInput,
  micros,
  formatUsd,
  capNote,
  joinNotes,
} from "./samApprovalCosts";

// The website audit report: the paid audit that gathers its data, the save
// that replaces an existing report, and the send to the company CRM.

export async function describeWebsiteAudit(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(startWebsiteAuditTool, args);
  if (input.maxCostUsd === undefined)
    return {
      ...FREE,
      effect: "Estimates the cost of a website audit. Nothing is started.",
    };
  const { organizationId, userId, userEmail, projectId } = args;
  const project = await ProjectRepository.getProjectForOrganization(
    projectId,
    organizationId,
  );
  if (!project) throw new AppError("NOT_FOUND", "Project not found.");
  const { estimate, hosted, url, aiPlan } = await quoteWebsiteAudit(input, {
    billing: { organizationId, userId, userEmail, projectId },
    project,
  });
  const partPrice = (usd: number) =>
    hosted
      ? `${creditsForProviderUsd(usd).toLocaleString("en-US")} credits`
      : formatUsd(usd);
  return {
    ...FREE,
    costUsd: estimate.providerUsd,
    costCredits: estimate.credits,
    effect: `Audits ${url}: crawls it${input.runLighthouse ? " with Lighthouse" : ""}, checks its AI readiness and looks up its search visibility${aiPlan ? `, and checks ${aiPlan.promptCount} prompts once in ${aiEngineList(aiPlan.engines)}` : ""}.`,
    items: [
      ...(input.pageUrls?.length ? input.pageUrls : [url]).map(
        (page) => `AI readiness: ${page}`,
      ),
      // Model calls are billed as used, so they are not in the cap.
      ...estimate.parts.map((part) =>
        part.billedAsUsed
          ? `${part.label}: about ${partPrice(part.usd)}, billed as used`
          : `${part.label}: ${partPrice(part.usd)}`,
      ),
    ],
    costNote: joinNotes(
      ...estimate.notes,
      micros(input.maxCostUsd) > micros(estimate.providerUsd) &&
        capNote(partPrice(input.maxCostUsd)),
    ),
    blocked:
      micros(estimate.providerUsd) > micros(input.maxCostUsd)
        ? ESTIMATE_CHANGED
        : null,
  };
}

export async function describeReportReplace(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(saveMarkdownReportTool, args);
  if (input.reportId === undefined)
    return { ...FREE, effect: `Saves the report "${input.title}".` };
  const report = await ReportRepository.getReport(
    input.projectId,
    input.reportId,
  );
  return {
    ...FREE,
    effect: `Replaces the report "${report?.title ?? input.title}".`,
    blocked: report ? null : "This report is not in this project.",
  };
}

export async function describeCrmSend(
  args: ApprovalArgs,
): Promise<SamToolApproval> {
  const input = parseInput(sendReportToCrmTool, args);
  const [config, report] = await Promise.all([
    getCrmConfig(),
    ReportRepository.getReport(input.projectId, input.reportId),
  ]);
  const target = config ? parseCrmTargetUrl(input.crmUrl, config.origin) : null;
  const blocked = !config
    ? "Sending to a CRM isn't set up."
    : !report
      ? "This report is not in this project."
      : !report.hasMarkdown
        ? "Only reports saved as Markdown can be sent."
        : !target
          ? "That isn't a CRM link to a deal, lead, contact or account."
          : null;
  return {
    ...FREE,
    effect: `Sends the report "${report?.title ?? input.reportId}" to the CRM, attached to this ${target?.entityType ?? "record"}.`,
    items: [target?.url ?? input.crmUrl],
    blocked,
  };
}
