import type { BillingCustomerContext } from "@/server/billing/subscription";
import { evaluate } from "@/shared/monitoring/evaluate";
import type { MonitorType, SkipReason } from "@/types/schemas/monitoring";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import { IncidentService } from "./IncidentService";

// System rules (credit limit, disconnected source) and the billing identity of
// work monitoring starts on its own. A leaf module: the scheduler, the
// evaluation tail and the tracker hooks all import it.

export const systemCustomer = (
  organizationId: string,
  projectId: string,
): BillingCustomerContext => ({
  userId: "system",
  userEmail: "system@openseo.so",
  organizationId,
  projectId,
});

/** Applies one system rule (always on, no baseline) to a single state. */
async function applySystemFinding(input: {
  projectId: string;
  runId: string;
  kind: "credit_limit_reached" | "source_disconnected";
  scopeKey: string;
  value: number;
  textValue: string | null;
}) {
  const rules = await MonitoringRepository.getRules(input.projectId);
  const rule = rules.find((r) => r.kind === input.kind);
  if (!rule) return [];
  const now = new Date().toISOString();
  const findings = evaluate(rule, {
    snapshots: [
      {
        metric: rule.metric,
        scopeType: "project",
        scopeKey: input.scopeKey,
        assetId: null,
        value: input.value,
        textValue: input.textValue,
        previousValue: null,
        sampleSize: null,
        periodStart: null,
        periodEnd: null,
        dataQuality: "complete",
        source: "system",
        collectedAt: now,
      },
    ],
    history: new Map(),
    openBaselines: new Map(),
    assets: new Map(),
    keywordLabels: new Map(),
    domains: [],
    changes: [],
    now,
  });
  const [assignee] = await MonitoringRepository.getResponsibleUserIds(
    input.projectId,
  );
  return IncidentService.applyFindings({
    projectId: input.projectId,
    runId: input.runId,
    findings,
    rules,
    defaultAssigneeUserId: assignee ?? null,
  });
}

/** Raises (or clears) the credit-limit warning for a paid monitor. */
export function applyCreditLimitFinding(input: {
  projectId: string;
  runId: string;
  monitor: MonitorType;
  reason: SkipReason | null;
}) {
  return applySystemFinding({
    projectId: input.projectId,
    runId: input.runId,
    kind: "credit_limit_reached",
    scopeKey: input.monitor,
    value: input.reason ? 1 : 0,
    textValue: input.reason
      ? input.reason === "project_limit"
        ? "project credit limit reached"
        : "not enough credits"
      : null,
  });
}

/** Raises (or clears) the disconnected warning for Search Console or GA4. */
export function applySourceFinding(input: {
  projectId: string;
  runId: string;
  source: "gsc" | "ga4";
  connected: boolean;
}) {
  return applySystemFinding({
    projectId: input.projectId,
    runId: input.runId,
    kind: "source_disconnected",
    scopeKey: input.source,
    value: input.connected ? 1 : 0,
    textValue: null,
  });
}
