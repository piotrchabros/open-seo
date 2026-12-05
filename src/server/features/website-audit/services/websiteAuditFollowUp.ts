import type { BillingCustomerContext } from "@/server/billing/subscription";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { BrandAnalysisService } from "@/server/features/brand-analysis/services/BrandAnalysisService";
import { WebsiteAuditRepository } from "@/server/features/website-audit/repositories/WebsiteAuditRepository";
import { asAppError, describeError } from "@/server/lib/errors";
import type { ErrorCode } from "@/shared/error-codes";

/**
 * Starts the brand analysis a website audit planned, once its AI run has
 * finished. The user approved it with the audit, so no second approval. Any
 * other run has no audit row and is left alone. A refusal (allowance, credits,
 * no answers) is stored on the audit for the report to explain; nothing here
 * throws on it, so the AI run never fails because of it.
 */
export async function startWebsiteAuditBrandAnalysis(
  aiRunId: string,
  customer: BillingCustomerContext,
): Promise<void> {
  const audit = await WebsiteAuditRepository.findByAiRunId(aiRunId);
  if (
    !audit?.brandAnalysisPlanned ||
    audit.brandAnalysisRunId ||
    audit.brandAnalysisError
  )
    return;
  const { projectId } = audit;
  const run = await AiVisibilityRepository.getRun(projectId, aiRunId);
  if (!run) return;
  let started: { runId: string } | { error: ErrorCode };
  try {
    // The window is the run's UTC day through today, so it covers the run's
    // answers and nothing older.
    const { runId } = await BrandAnalysisService.start({
      customer: { ...customer, projectId },
      from: run.createdAt.slice(0, 10),
      to: new Date().toISOString().slice(0, 10),
    });
    started = { runId };
  } catch (error) {
    console.warn(
      `[website-audit] ${audit.id} brand analysis: ${describeError(error)}`,
    );
    started = { error: asAppError(error)?.code ?? "INTERNAL_ERROR" };
  }
  await WebsiteAuditRepository.setBrandAnalysis(audit.id, started);
}
