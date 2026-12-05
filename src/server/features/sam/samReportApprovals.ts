import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { ReportRepository } from "@/server/features/reports/repositories/ReportRepository";
import { WebsiteAuditService } from "@/server/features/website-audit/services/WebsiteAuditService";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { saveMarkdownReportTool } from "@/server/mcp/tools/report-markdown-tools";
import { startWebsiteAuditTool } from "@/server/mcp/tools/website-audit-tools";
import { creditsForProviderUsd } from "@/shared/billing";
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

// The website audit report: the paid audit that gathers its data, and the
// save that replaces an existing report.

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
  const [estimate, hosted] = await Promise.all([
    WebsiteAuditService.estimate(input, {
      billing: { organizationId, userId, userEmail, projectId },
      project,
    }),
    isHostedServerAuthMode(),
  ]);
  const url =
    input.url?.trim() || (project.domain ? `https://${project.domain}` : "");
  const partPrice = (usd: number) =>
    hosted
      ? `${creditsForProviderUsd(usd).toLocaleString("en-US")} credits`
      : formatUsd(usd);
  return {
    ...FREE,
    costUsd: estimate.providerUsd,
    costCredits: estimate.credits,
    effect: `Audits ${url}: crawls it${input.runLighthouse ? " with Lighthouse" : ""}, checks its AI readiness and looks up its search visibility${input.includeAiVisibility ? " and AI visibility" : ""}.`,
    items: [
      ...(input.pageUrls?.length ? input.pageUrls : [url]).map(
        (page) => `AI readiness: ${page}`,
      ),
      ...estimate.parts.map((part) => `${part.label}: ${partPrice(part.usd)}`),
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
