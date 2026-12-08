import { beforeEach, describe, expect, it, vi } from "vitest";
import { alertIncidents, monitorRuns, thresholdRules } from "@/db/schema";
import type { Finding } from "@/shared/monitoring/evaluate";
import type { Severity } from "@/types/schemas/monitoring";
import { IncidentService } from "./IncidentService";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const T0 = Date.parse("2026-12-01T03:00:00Z");
const day = (n: number) => new Date(T0 + n * 86_400_000);

function finding(fires: boolean, severity: Severity = "critical"): Finding {
  return {
    ruleId: `rule-${severity}`,
    kind: "page_noindex",
    severity,
    incidentKey: "page_noindex:page:home",
    scopeType: "page",
    scopeKey: "home",
    assetId: null,
    metric: "noindex",
    fires,
    currentValue: fires ? 1 : 0,
    baselineValue: null,
    delta: null,
    comparison: "absolute",
    comparisonStart: null,
    comparisonEnd: null,
    source: "direct_fetch",
    title: "Priority page set to noindex",
    description: "",
    evidence: [
      {
        kind: "directive",
        label: "Robots",
        valueText: "noindex",
        href: null,
        backlinkChangeId: null,
      },
    ],
  };
}

const rules = (mutedUntil: string | null = null) =>
  (["critical", "warning"] as const).map((severity) => ({
    id: `rule-${severity}`,
    cooldownHours: 24,
    mutedUntil,
  }));

let run = 0;
async function apply(findings: Finding[], now: Date, mutedUntil?: string) {
  const runId = `run-${++run}`;
  await testDb.db.insert(monitorRuns).values({
    id: runId,
    projectId: "project",
    monitor: "indexation",
    trigger: "scheduled",
    status: "complete",
    startedAt: now.toISOString(),
  });
  return IncidentService.applyFindings({
    projectId: "project",
    runId,
    findings,
    rules: rules(mutedUntil ?? null),
    defaultAssigneeUserId: "owner",
    now,
  });
}

const incidents = () => testDb.db.select().from(alertIncidents);

beforeEach(async () => {
  await testDb.seedProject();
  await testDb.db.insert(thresholdRules).values(
    (["critical", "warning"] as const).map((severity) => ({
      id: `rule-${severity}`,
      projectId: "project",
      kind: "page_noindex" as const,
      area: "technical" as const,
      severity,
      metric: "noindex",
      scopeType: "page" as const,
      comparison: "absolute" as const,
      operator: "state_is" as const,
      thresholdValue: 1,
      cooldownHours: 24,
      updatedAt: day(0).toISOString(),
    })),
  );
});

describe("IncidentService.applyFindings", () => {
  it("keeps one incident and one notification over seven firing runs", async () => {
    const intents = [];
    for (let i = 0; i < 7; i++)
      intents.push(...(await apply([finding(true)], day(i))));
    expect(await incidents()).toHaveLength(1);
    expect(intents.map((i) => i.kind)).toEqual(["incident_new"]);
  });

  it("resolves on a clear run with a recovery notification", async () => {
    await apply([finding(true)], day(0));
    const intents = await apply([finding(false)], day(1));
    expect(intents.map((i) => i.kind)).toEqual(["incident_recovered"]);
    expect((await incidents())[0]).toMatchObject({
      status: "resolved",
      resolutionReason: "recovered",
      resolvedValue: 0,
    });
  });

  it("reopens the same incident when it returns within the cooldown", async () => {
    await apply([finding(true)], day(0));
    await apply([finding(false)], day(1));
    await apply([finding(true)], new Date(day(1).getTime() + 3_600_000));
    const rows = await incidents();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("detected");
  });

  it("leaves the incident alone when a run has no finding for it", async () => {
    await apply([finding(true)], day(0));
    expect(await apply([], day(1))).toEqual([]);
    expect((await incidents())[0]?.status).toBe("detected");
  });

  it("escalates once from warning to critical", async () => {
    await apply([finding(true, "warning")], day(0));
    const first = await apply(
      [finding(true, "critical"), finding(true, "warning")],
      day(1),
    );
    const second = await apply([finding(true, "critical")], day(2));
    // Flapping down and back up is not a new escalation.
    await apply([finding(true, "warning")], day(3));
    const third = await apply([finding(true, "critical")], day(4));
    expect(first.map((i) => i.kind)).toEqual(["incident_escalated"]);
    expect(second).toEqual([]);
    expect(third).toEqual([]);
    expect((await incidents())[0]?.severity).toBe("critical");
  });

  it("updates a muted rule's incident without notifying", async () => {
    const intents = await apply([finding(true)], day(0), day(30).toISOString());
    expect(intents).toEqual([]);
    expect(await incidents()).toHaveLength(1);
  });
});
