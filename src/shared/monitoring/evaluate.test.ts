import { describe, expect, it } from "vitest";
import type { RuleKind, Severity } from "@/types/schemas/monitoring";
import {
  evaluate,
  historyKey,
  type ChangeInfo,
  type DomainInfo,
  type EvaluateContext,
  type RuleInput,
  type SnapshotInput,
} from "./evaluate";

const NOW = "2026-12-08T06:00:00.000Z";

function rule(
  kind: RuleKind,
  severity: Severity,
  thresholdValue: number,
  extra: Partial<RuleInput> = {},
): RuleInput {
  return {
    id: `${kind}-${severity}`,
    kind,
    severity,
    metric: "",
    thresholdValue,
    minimumSample: null,
    windowDays: null,
    ...extra,
  };
}

function snap(
  metric: string,
  value: number | null,
  extra: Partial<SnapshotInput> = {},
): SnapshotInput {
  return {
    metric,
    scopeType: "project",
    scopeKey: "project",
    assetId: null,
    value,
    textValue: null,
    previousValue: null,
    sampleSize: null,
    periodStart: null,
    periodEnd: null,
    dataQuality: "complete",
    source: "direct_fetch",
    collectedAt: NOW,
    ...extra,
  };
}

function ctx(extra: Partial<EvaluateContext> = {}): EvaluateContext {
  return {
    snapshots: [],
    history: new Map(),
    openBaselines: new Map(),
    assets: new Map(),
    keywordLabels: new Map(),
    domains: [],
    changes: [],
    now: NOW,
    ...extra,
  };
}

const keyword = (value: number | null, prior: (number | null)[]) =>
  ctx({
    snapshots: [
      snap("position", value, { scopeType: "keyword", scopeKey: "kw1" }),
    ],
    history: new Map([[historyKey("position", "kw1"), prior]]),
  });

const domain = (mark: DomainInfo["mark"]): DomainInfo => ({
  id: `d-${mark}`,
  domain: `${mark}.example`,
  mark,
  rank: 100,
  lost: true,
});

const lostDomain = (domainId: string, daysAgo = 1): ChangeInfo => ({
  id: `c-${domainId}`,
  kind: "lost_domain",
  domainId,
  domain: `${domainId}.example`,
  targetUrlKey: null,
  targetUrl: null,
  sourceUrl: null,
  dofollow: null,
  detectedAt: new Date(Date.parse(NOW) - daysAgo * 86_400_000).toISOString(),
});

const backlinkCtx = (extra: Partial<EvaluateContext>) =>
  ctx({ snapshots: [snap("referring_domains", 120)], ...extra });

describe("evaluate", () => {
  it("fires page_noindex while the page carries noindex", () => {
    const [f] = evaluate(
      rule("page_noindex", "critical", 1),
      ctx({
        snapshots: [
          snap("noindex", 1, {
            scopeType: "page",
            scopeKey: "a1",
            textValue: "X-Robots-Tag: noindex",
          }),
        ],
      }),
    );
    expect(f?.fires).toBe(true);
    expect(f?.evidence.length).toBeGreaterThan(0);
  });

  it("fires critical rank_band_exit when a TOP 3 keyword falls to 12", () => {
    const [f] = evaluate(
      rule("rank_band_exit", "critical", 10),
      keyword(12, [3]),
    );
    expect(f?.fires).toBe(true);
  });

  it("returns no finding for a partial or failed reading", () => {
    for (const dataQuality of ["partial", "failed"] as const) {
      const c = keyword(30, [2]);
      c.snapshots[0] = { ...c.snapshots[0], dataQuality };
      expect(evaluate(rule("rank_drop_positions", "critical", 5), c)).toEqual(
        [],
      );
    }
  });

  it("waits for a second not-found reading before treating it as a drop", () => {
    const r = rule("rank_drop_positions", "critical", 5);
    expect(evaluate(r, keyword(null, [3]))).toEqual([]);
    expect(evaluate(r, keyword(null, [null, 3]))[0]?.fires).toBe(true);
  });

  it("compares GSC clicks only above the minimum sample", () => {
    const r = rule("gsc_clicks_drop_pct", "critical", 30, {
      minimumSample: 100,
    });
    const clicks = (value: number, previousValue: number) =>
      ctx({
        snapshots: [
          snap("organic_clicks", value, {
            previousValue,
            periodStart: "2026-11-30",
            periodEnd: "2026-12-06",
          }),
        ],
      });
    const [f] = evaluate(r, clicks(260, 400));
    expect(f?.fires).toBe(true);
    expect(f?.comparisonStart).toBe("2026-11-23");
    expect(evaluate(r, clicks(30, 60))).toEqual([]);
  });

  it("fires for a newly lost important domain only", () => {
    const longLost = { ...domain("important"), id: "d-long-lost" };
    const findings = evaluate(
      rule("backlink_domain_lost_marked", "warning", 1),
      backlinkCtx({
        domains: [domain("important"), domain("excluded"), longLost],
        changes: [lostDomain("d-important"), lostDomain("d-excluded")],
      }),
    );
    expect(findings.map((f) => [f.scopeKey, f.fires])).toEqual([
      ["d-important", true],
    ]);
  });

  it("counts lost domains over the rule window", () => {
    const losses = ["a", "b", "c", "d"].map((id) => lostDomain(id));
    const [any] = evaluate(
      rule("backlink_domains_lost_count", "critical", 4, { windowDays: 7 }),
      backlinkCtx({ changes: [...losses, lostDomain("old", 9)] }),
    );
    expect(any).toMatchObject({ fires: true, currentValue: 4 });

    const important = ["a", "b", "c"].map((id) => ({
      ...domain("important"),
      id,
    }));
    const [imp] = evaluate(
      rule("backlink_important_lost_count", "critical", 3, { windowDays: 7 }),
      backlinkCtx({ domains: important, changes: losses }),
    );
    expect(imp).toMatchObject({ fires: true, currentValue: 3 });
  });

  it.each([
    {
      kind: "perf_threshold",
      metric: "lcp_ms",
      threshold: 4000,
      bad: 4600,
      good: 3900,
      scopeType: "page",
    },
    {
      kind: "ssl_expiry_days",
      metric: "ssl_days_left",
      threshold: 14,
      bad: 10,
      good: 20,
      scopeType: "project",
    },
  ] as const)(
    "fires critical $kind past its threshold",
    ({ kind, metric, threshold, bad, good, scopeType }) => {
      const r = rule(kind, "critical", threshold, { metric });
      const at = (value: number) =>
        ctx({
          snapshots: [snap(metric, value, { scopeType, scopeKey: "s1" })],
        });
      expect(evaluate(r, at(bad))[0]?.fires).toBe(true);
      expect(evaluate(r, at(good))[0]?.fires).toBe(false);
    },
  );

  it("needs two low AI visibility runs before firing", () => {
    const r = rule("ai_visibility_drop_points", "critical", 10);
    const run = (prior: number[]) =>
      ctx({
        snapshots: [snap("brand_visibility", 40)],
        history: new Map([[historyKey("brand_visibility", "project"), prior]]),
      });
    expect(evaluate(r, run([60]))).toEqual([]);
    expect(evaluate(r, run([58, 60]))[0]?.fires).toBe(false);
    expect(evaluate(r, run([45, 60]))[0]?.fires).toBe(true);
  });
});
