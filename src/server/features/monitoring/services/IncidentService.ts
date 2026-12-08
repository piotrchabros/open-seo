import { and, eq, inArray, ne } from "drizzle-orm";
import { runBatch } from "@/db/runBatch";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { alertIncidents, incidentEvents, incidentEvidence } from "@/db/schema";
import { pickFindings, type Finding } from "@/shared/monitoring/evaluate";
import { RULE_DEFINITIONS } from "@/shared/monitoring/rules";
import type {
  NotificationKind,
  ResolutionReason,
  Severity,
} from "@/types/schemas/monitoring";
import {
  IncidentRepository,
  type IncidentRow,
} from "../repositories/IncidentRepository";

// Turns findings into incidents: one open incident per problem, updated while
// it lasts, escalated when its severity rises, resolved when it recovers and
// reopened if it returns within the rule's cooldown.

export type NotificationIntent = {
  kind: Extract<
    NotificationKind,
    "incident_new" | "incident_escalated" | "incident_recovered"
  >;
  incidentId: string;
  severity: Severity;
};

type RuleState = {
  id: string;
  cooldownHours: number;
  mutedUntil: string | null;
};

type ApplyInput = {
  projectId: string;
  runId: string;
  findings: Finding[];
  rules: RuleState[];
  /** First responsible member, the default assignee of new incidents. */
  defaultAssigneeUserId: string | null;
  now?: Date;
};

const SEVERITY_RANK: Record<Severity, number> = { warning: 1, critical: 2 };

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

function event(
  tx: Tx,
  incidentId: string,
  kind: (typeof incidentEvents.$inferInsert)["kind"],
  createdAt: string,
  values: { fromValue?: string | null; toValue?: string | null } = {},
) {
  return tx.insert(incidentEvents).values({
    id: crypto.randomUUID(),
    incidentId,
    kind,
    actorUserId: null,
    fromValue: values.fromValue ?? null,
    toValue: values.toValue ?? null,
    createdAt,
  });
}

function evidenceRows(tx: Tx, incidentId: string, f: Finding, at: string) {
  return [
    tx
      .delete(incidentEvidence)
      .where(eq(incidentEvidence.incidentId, incidentId)),
    ...f.evidence.slice(0, 50).map((e) =>
      tx.insert(incidentEvidence).values({
        id: crypto.randomUUID(),
        incidentId,
        kind: e.kind,
        label: e.label,
        valueText: e.valueText,
        href: e.href,
        backlinkChangeId: e.backlinkChangeId,
        observedAt: at,
      }),
    ),
  ];
}

function findingValues(f: Finding, runId: string, at: string) {
  return {
    title: f.title,
    description: f.description,
    currentValue: f.currentValue,
    baselineValue: f.baselineValue,
    delta: f.delta,
    comparison: f.comparison,
    comparisonStart: f.comparisonStart,
    comparisonEnd: f.comparisonEnd,
    lastSeenAt: at,
    lastRunId: runId,
    updatedAt: at,
  };
}

const isMuted = (until: string | null | undefined, at: string) =>
  !!until && until > at;

async function applyOnce(input: ApplyInput): Promise<NotificationIntent[]> {
  const at = (input.now ?? new Date()).toISOString();
  const findings = pickFindings(input.findings);
  if (findings.length === 0) return [];
  const rules = new Map(input.rules.map((r) => [r.id, r]));
  const maxCooldown = Math.max(0, ...input.rules.map((r) => r.cooldownHours));
  const open = await IncidentRepository.findOpen(input.projectId);
  const openByKey = new Map(open.map((i) => [i.incidentKey, i]));
  // Only a firing finding without an open incident can reopen one.
  const reopenable = await IncidentRepository.findReopenable(
    input.projectId,
    findings.flatMap((f) =>
      f.fires && !openByKey.has(f.incidentKey) ? [f.incidentKey] : [],
    ),
    new Date(Date.parse(at) - maxCooldown * 3_600_000).toISOString(),
  );
  const resolvedByKey = new Map(reopenable.map((i) => [i.incidentKey, i]));

  const intents: NotificationIntent[] = [];
  const statements: ((tx: Tx) => Promise<unknown>[])[] = [];

  for (const f of findings) {
    const rule = rules.get(f.ruleId);
    const ruleMuted = isMuted(rule?.mutedUntil, at);
    const existing = openByKey.get(f.incidentKey);

    if (!f.fires) {
      if (!existing) continue;
      statements.push((tx) => [
        tx
          .update(alertIncidents)
          .set({
            status: "resolved",
            resolvedAt: at,
            resolvedValue: f.currentValue,
            resolutionReason: "recovered",
            lastRunId: input.runId,
            updatedAt: at,
          })
          .where(eq(alertIncidents.id, existing.id)),
        event(tx, existing.id, "resolved", at, { toValue: "recovered" }),
      ]);
      if (!isMuted(existing.mutedUntil, at) && !ruleMuted) {
        intents.push({
          kind: "incident_recovered",
          incidentId: existing.id,
          severity: existing.severity,
        });
      }
      continue;
    }

    if (existing) {
      const rises =
        SEVERITY_RANK[f.severity] > SEVERITY_RANK[existing.severity];
      // Flapping back up to a severity already notified is not news.
      const notify =
        rises &&
        SEVERITY_RANK[f.severity] >
          SEVERITY_RANK[existing.notifiedSeverity ?? existing.severity];
      statements.push((tx) => [
        tx
          .update(alertIncidents)
          .set({
            ...findingValues(f, input.runId, at),
            severity: f.severity,
            ruleId: f.ruleId,
            ...(notify && { notifiedSeverity: f.severity }),
          })
          .where(eq(alertIncidents.id, existing.id)),
        ...evidenceRows(tx, existing.id, f, at),
        ...(rises
          ? [
              event(tx, existing.id, "escalated", at, {
                fromValue: existing.severity,
                toValue: f.severity,
              }),
            ]
          : []),
      ]);
      if (notify && !isMuted(existing.mutedUntil, at) && !ruleMuted) {
        intents.push({
          kind: "incident_escalated",
          incidentId: existing.id,
          severity: f.severity,
        });
      }
      continue;
    }

    const resolved = resolvedByKey.get(f.incidentKey);
    const cooldownMs = (rule?.cooldownHours ?? 0) * 3_600_000;
    if (
      resolved?.resolvedAt &&
      Date.parse(resolved.resolvedAt) >= Date.parse(at) - cooldownMs
    ) {
      statements.push((tx) => [
        tx
          .update(alertIncidents)
          .set({
            ...findingValues(f, input.runId, at),
            status: "detected",
            severity: f.severity,
            ruleId: f.ruleId,
            resolvedAt: null,
            resolvedValue: null,
            resolutionReason: null,
            notifiedSeverity: f.severity,
          })
          .where(eq(alertIncidents.id, resolved.id)),
        ...evidenceRows(tx, resolved.id, f, at),
        event(tx, resolved.id, "reopened", at),
      ]);
      if (!isMuted(resolved.mutedUntil, at) && !ruleMuted) {
        intents.push({
          kind: "incident_new",
          incidentId: resolved.id,
          severity: f.severity,
        });
      }
      continue;
    }

    const id = crypto.randomUUID();
    const def = RULE_DEFINITIONS[f.kind];
    const assignee = input.defaultAssigneeUserId;
    statements.push((tx) => [
      tx.insert(alertIncidents).values({
        ...findingValues(f, input.runId, at),
        id,
        projectId: input.projectId,
        ruleId: f.ruleId,
        ruleKind: f.kind,
        area: def.area,
        incidentKey: f.incidentKey,
        scopeType: f.scopeType,
        scopeKey: f.scopeKey,
        assetId: f.assetId,
        status: "detected",
        severity: f.severity,
        metric: f.metric,
        source: f.source,
        suggestedFix: def.fix,
        detectedAt: at,
        assigneeUserId: assignee,
        notifiedSeverity: f.severity,
        createdAt: at,
      }),
      ...evidenceRows(tx, id, f, at),
      event(tx, id, "detected", at, { toValue: f.severity }),
      ...(assignee
        ? [event(tx, id, "assigned", at, { toValue: assignee })]
        : []),
    ]);
    if (!ruleMuted) {
      intents.push({
        kind: "incident_new",
        incidentId: id,
        severity: f.severity,
      });
    }
  }

  if (statements.length > 0) {
    await runBatch((tx) => statements.flatMap((build) => build(tx)));
  }
  return intents;
}

/**
 * Applies a run's findings in one batch and returns the notifications to send.
 * A concurrent run may open the same incident first; the partial unique index
 * then rejects the insert, and a second pass updates the incident instead.
 */
async function applyFindings(input: ApplyInput) {
  try {
    return await applyOnce(input);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return applyOnce(input);
  }
}

/**
 * Resolves open incidents without a notification, when the rule or asset
 * they belong to is disabled or removed.
 */
async function resolveSilently(input: {
  projectId: string;
  reason: Extract<
    ResolutionReason,
    "rule_removed" | "asset_removed" | "manual"
  >;
  ruleIds?: string[];
  assetIds?: string[];
  incidentIds?: string[];
  actorUserId?: string | null;
}) {
  const at = new Date().toISOString();
  const open = await IncidentRepository.findOpen(input.projectId);
  const targets = open.filter(
    (i: IncidentRow) =>
      (input.ruleIds && i.ruleId && input.ruleIds.includes(i.ruleId)) ||
      (input.assetIds && i.assetId && input.assetIds.includes(i.assetId)) ||
      (input.incidentIds && input.incidentIds.includes(i.id)),
  );
  if (targets.length === 0) return 0;
  const ids = targets.map((t) => t.id);
  // Chunked: each statement stays under the 100 bound-parameter limit.
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    await runBatch((tx) => [
      tx
        .update(alertIncidents)
        .set({
          status: "resolved",
          resolvedAt: at,
          resolutionReason: input.reason,
          updatedAt: at,
        })
        .where(
          and(
            eq(alertIncidents.projectId, input.projectId),
            inArray(alertIncidents.id, chunk),
            ne(alertIncidents.status, "resolved"),
          ),
        ),
      ...chunk.map((id) =>
        tx.insert(incidentEvents).values({
          id: crypto.randomUUID(),
          incidentId: id,
          kind: "resolved",
          actorUserId: input.actorUserId ?? null,
          fromValue: null,
          toValue: input.reason,
          createdAt: at,
        }),
      ),
    ]);
  }
  return ids.length;
}

export const IncidentService = { applyFindings, resolveSilently };
