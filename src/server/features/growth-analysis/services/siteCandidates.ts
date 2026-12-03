// Readiness checks and AI bot errors: problems on the site itself.
import { groupBy, sortBy } from "remeda";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { ReadinessRepository } from "@/server/features/readiness/repositories/ReadinessRepository";
import { TrafficAggregatesRepository } from "@/server/features/traffic/repositories/TrafficAggregatesRepository";
import { TrafficRepository } from "@/server/features/traffic/repositories/TrafficRepository";
import {
  auditHost,
  clamp,
  KEY_PAGE_BUSINESS,
  MAX_TARGETS,
} from "@/server/features/growth-actions/services/auditFindings";
import { READINESS_FIX_TEXT } from "@/server/lib/readiness/checks";
import {
  actionKeySchema,
  actionKeyTechnical,
  actionUrlKey,
} from "@/shared/action-keys";
import { AI_BOTS } from "@/shared/ai-bots";
import { getIssueDescriptor } from "@/shared/audit-issues";
import { bareDomain } from "@/shared/rank-tracking";
import type {
  ActionCandidate,
  CandidateTarget,
} from "@/server/features/growth-actions/types";
import {
  ANALYSIS_WINDOW_DAYS,
  DAY_MS,
  signalCandidate,
  type CollectContext,
  type Collected,
} from "./signalCandidate";
import { clearedBotErrors, MIN_BOT_HITS } from "./botRecovery";
import { loadPageKeys } from "./pageKeys";

const MAX_CANDIDATES = 25;
const RESULT_LIMIT = 500;
const BOT_ROW_LIMIT = 500;
const SCHEMA_TYPES: Record<string, string> = {
  breadcrumb: "BreadcrumbList",
  faq: "FAQPage",
  organization: "Organization",
};
const pagesDemand = (pages: number) =>
  clamp(Math.log(1 + pages) / Math.log(101));
const pageTarget = (key: string, url: string): CandidateTarget => ({
  kind: "page",
  targetKey: key,
  label: url,
  promptId: null,
  url,
  keyword: null,
});
const empty = (
  source: "readiness" | "bot_traffic",
  status: "missing" | "empty",
): Collected => ({
  input: { source, status, rowCount: null, fromDate: null, toDate: null },
  candidates: [],
  reported: [],
  judged: [],
});

type Failure = {
  check: string;
  reasons: string[];
  url: string;
  key: string;
  checkedAt: string;
};
/** The newest check among failing pages: a pass elsewhere is no new sighting. */
const lastFailedAt = (rows: Failure[]) =>
  sortBy(rows, [(row) => row.checkedAt, "desc"])[0].checkedAt;

export async function readReadiness(
  projectId: string,
  _ctx: CollectContext,
): Promise<Collected> {
  const audit = (
    await ReadinessRepository.listAudits(projectId, { limit: 20 })
  ).find((row) => row.status === "completed" && row.completedAt);
  if (!audit?.completedAt) return empty("readiness", "missing");
  // The newest result of each URL, so an audit of one page judges only that page.
  const results = await ReadinessRepository.listLatestCheckedResults(
    projectId,
    RESULT_LIMIT,
  );
  if (results.length === 0) return empty("readiness", "empty");

  const { keyPageKeys, urlKeyOf } = await loadPageKeys(projectId);
  const checkNames = new Set(
    results.flatMap((result) => result.checks.map((row) => row.check)),
  );
  const failures: Failure[] = results.flatMap((result) =>
    result.checks.flatMap((row) => {
      const key = actionUrlKey(result.url);
      return row.outcome === "fail" && key
        ? [
            {
              check: row.check,
              reasons: (row.detail ?? "").split(","),
              url: result.url,
              key,
              checkedAt: result.checkedAt,
            },
          ]
        : [];
    }),
  );
  const href = `/p/${projectId}/readiness`;
  const finding = (label: string, pages: number, seenAt: string) => ({
    evidenceKey: "pages",
    kind: "finding" as const,
    label,
    valueText: String(pages),
    provenance: "measured" as const,
    fromDate: null,
    observedAt: seenAt,
    sampleSize: null,
    engines: null,
    href,
  });
  const stepsOf = (rows: Failure[]) => {
    const texts = [
      ...new Set(
        rows.flatMap((row) =>
          row.reasons.flatMap(
            (reason) => READINESS_FIX_TEXT[`${row.check}:${reason}`] ?? [],
          ),
        ),
      ),
    ];
    return texts.map((text, i) => `${i + 1}. ${text}`).join("\n");
  };
  const candidates: (ActionCandidate & { key: boolean })[] = [];

  // Missing structured data: one action per page and type, Organization one per host.
  for (const [check, schemaType] of Object.entries(SCHEMA_TYPES)) {
    const rows = failures.filter((row) => row.check === check);
    const groups =
      check === "organization"
        ? groupBy(rows, (row) => auditHost(row.url) ?? row.key)
        : groupBy(rows, (row) => urlKeyOf(row.url) ?? row.key);
    for (const [scope, group] of Object.entries(groups)) {
      const host = auditHost(group[0].url) ?? scope;
      const urlKey = check === "organization" ? null : scope;
      const seenAt = lastFailedAt(group);
      const title = urlKey
        ? `Fix ${schemaType} markup on ${urlKey}`
        : `Fix ${schemaType} markup on ${host}`;
      candidates.push({
        ...signalCandidate({
          sourceKey: `signal:readiness-schema:${schemaType}:${scope}`,
          seenAt,
          label: title.slice(0, 300),
          action: {
            dedupeKey: actionKeySchema(schemaType, urlKey, host),
            type: "schema",
            theme: "Structured data",
            title: title.slice(0, 200),
            reason: `The AI readiness check found no complete ${schemaType} markup on ${urlKey ? "this page" : `${group.length} checked ${group.length === 1 ? "page" : "pages"}`}, so AI assistants get no structured facts there.`,
            steps: stepsOf(group),
            effort: "small",
            factors: {
              demand: null,
              gap: 0.6,
              business: group.some((row) =>
                keyPageKeys.has(urlKeyOf(row.url) ?? row.key),
              )
                ? KEY_PAGE_BUSINESS
                : null,
            },
            smallSample: false,
            targets: group
              .slice(0, MAX_TARGETS)
              .map((row) => pageTarget(row.key, row.url)),
          },
          evidence: [finding(title, group.length, seenAt)],
        }),
        key: group.some((row) => keyPageKeys.has(urlKeyOf(row.url) ?? row.key)),
      });
    }
  }

  // Every other failing check: one action per check and host.
  const others = failures.filter((row) => !(row.check in SCHEMA_TYPES));
  for (const [id, group] of Object.entries(
    groupBy(others, (row) => `${row.check}:${auditHost(row.url)}`),
  )) {
    const [check, host] = id.split(":");
    const pages = new Map(group.map((row) => [row.key, row.url]));
    const onKeyPage = [...pages.keys()].some((key) => keyPageKeys.has(key));
    const title = `AI readiness: ${check} problems on ${host}`;
    const seenAt = lastFailedAt(group);
    candidates.push({
      ...signalCandidate({
        sourceKey: `signal:readiness:${check}:${host}`,
        seenAt,
        label: title.slice(0, 300),
        action: {
          dedupeKey: actionKeyTechnical(`readiness-${check}`, host),
          type: "technical",
          theme: "Technical health",
          title: title.slice(0, 200),
          reason: `${pages.size} checked ${pages.size === 1 ? "page fails" : "pages fail"} the ${check} check, which makes them harder for AI assistants to read and cite.`,
          steps: stepsOf(group),
          effort: "medium",
          factors: {
            demand: pagesDemand(pages.size),
            gap: 0.6,
            business: onKeyPage ? KEY_PAGE_BUSINESS : null,
          },
          smallSample: false,
          targets: [...pages]
            .slice(0, MAX_TARGETS)
            .map(([key, url]) => pageTarget(key, url)),
        },
        evidence: [finding(title, pages.size, seenAt)],
      }),
      key: onKeyPage,
    });
  }

  // Solved needs proof: the whole list was read, and every page of the scope
  // was checked and passes. A crawl pass may be a robots.txt that did not load.
  const full = results.length < RESULT_LIMIT;
  const passes = new Map<string, boolean>();
  for (const result of full ? results : []) {
    const host = auditHost(result.url);
    const key = actionUrlKey(result.url);
    for (const check of checkNames) {
      const outcome = result.checks.find((row) => row.check === check)?.outcome;
      // Organization markup applies by URL alone, so a failing page stays one.
      if (check === "organization" && outcome === "na") continue;
      const type = SCHEMA_TYPES[check];
      const scope = check === "organization" ? host : urlKeyOf(result.url);
      const sourceKey = type
        ? `signal:readiness-schema:${type}:${scope ?? key}`
        : `signal:readiness:${check}:${host}`;
      passes.set(
        sourceKey,
        outcome === "pass" &&
          check !== "crawl" &&
          passes.get(sourceKey) !== false,
      );
    }
  }

  const ranked = sortBy(
    candidates,
    [(c) => c.key, "desc"],
    [(c) => c.sources[0].sourceKey, "asc"],
  );
  return {
    input: {
      source: "readiness",
      status: "used",
      rowCount: results.length,
      fromDate: null,
      toDate: audit.completedAt.slice(0, 10),
    },
    candidates: ranked
      .slice(0, MAX_CANDIDATES)
      .map(({ key: _key, ...candidate }) => candidate),
    reported: ranked.map((c) => c.sources[0].sourceKey),
    judged: full ? ["signal:readiness-schema:", "signal:readiness:"] : [],
    cleared: [...passes].flatMap(([sourceKey, pass]) =>
      pass ? sourceKey : [],
    ),
  };
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export async function readBotTraffic(
  projectId: string,
  ctx: CollectContext,
): Promise<Collected> {
  const site = await TrafficRepository.getSiteByProject(projectId);
  if (!site) return empty("bot_traffic", "missing");
  const project = await ProjectRepository.getProjectById(projectId);
  const host = bareDomain(project?.domain ?? "");
  const now = Date.parse(ctx.now);
  const range = {
    from: day(now - ANALYSIS_WINDOW_DAYS * DAY_MS),
    to: day(now - DAY_MS),
  };
  const botIds = AI_BOTS.filter((bot) => bot.category !== "seo_crawler").map(
    (bot) => bot.id,
  );
  const [latest, rows] = await Promise.all([
    TrafficAggregatesRepository.latestHit(site.id, botIds),
    TrafficAggregatesRepository.problemRows(
      site.id,
      range,
      botIds,
      BOT_ROW_LIMIT,
    ),
  ]);
  if (!host || !latest || latest.ts.slice(0, 10) < range.from) {
    return empty("bot_traffic", "empty");
  }

  const { keyPageKeys } = await loadPageKeys(projectId);
  const candidates: ActionCandidate[] = [];
  for (const errorClass of [4, 5] as const) {
    // problemRows also returns 3xx and one row per status and redirect target.
    const byPath = Object.entries(
      groupBy(
        rows.filter((row) => Math.floor(row.status / 100) === errorClass),
        (row) => row.path,
      ),
    )
      .map(([path, group]) => ({
        path,
        hits: group.reduce((sum, row) => sum + row.hits, 0),
        status: sortBy(group, (row) => -row.hits)[0].status,
        lastSeen:
          sortBy(group, (row) => row.lastSeen).at(-1)?.lastSeen ?? latest.ts,
      }))
      .filter((page) => page.hits >= MIN_BOT_HITS);
    if (byPath.length === 0) continue;

    const pages = sortBy(byPath, (page) => -page.hits).slice(0, MAX_TARGETS);
    const total = byPath.reduce((sum, page) => sum + page.hits, 0);
    const descriptor = getIssueDescriptor(
      errorClass === 4 ? "broken-page" : "server-error",
    );
    const targets = pages.flatMap((page) => {
      const url = `https://${host}${page.path}`;
      const key = actionUrlKey(url);
      return key ? [pageTarget(key, url)] : [];
    });
    const title =
      errorClass === 4
        ? `AI bots request missing pages on ${host}`
        : `AI bots get server errors on ${host}`;
    candidates.push(
      signalCandidate({
        sourceKey: `signal:bot-errors:${errorClass}xx:${host}`,
        seenAt:
          sortBy(pages, (page) => page.lastSeen).at(-1)?.lastSeen ?? latest.ts,
        label: title,
        action: {
          dedupeKey: actionKeyTechnical(
            errorClass === 4 ? "broken-page" : "server-error",
            host,
          ),
          type: "technical",
          theme: "Technical health",
          title,
          reason:
            `${byPath.length} ${byPath.length === 1 ? "page" : "pages"} on ${host} returned ${errorClass}xx errors to AI bots ${total} times in the last ${ANALYSIS_WINDOW_DAYS} days. ${descriptor?.explanation ?? ""}`.trim(),
          steps: descriptor?.howToFix ?? "",
          effort: errorClass === 4 ? "medium" : "large",
          factors: {
            demand: pagesDemand(byPath.length),
            gap: errorClass === 4 ? 0.6 : 1,
            business: targets.some((target) =>
              keyPageKeys.has(target.targetKey),
            )
              ? KEY_PAGE_BUSINESS
              : null,
          },
          smallSample: false,
          targets,
        },
        evidence: pages.map((page) => ({
          evidenceKey: `path:${page.path}`,
          kind: "finding",
          label: page.path,
          valueText: `${page.status}, ${page.hits} AI bot hits, last seen ${page.lastSeen.slice(0, 10)}`,
          provenance: "measured",
          fromDate: range.from,
          observedAt: page.lastSeen,
          sampleSize: null,
          engines: null,
          href: `/p/${projectId}/traffic/logs`,
        })),
      }),
    );
  }
  const full = rows.length < BOT_ROW_LIMIT;
  return {
    input: {
      source: "bot_traffic",
      status: "used",
      rowCount: rows.length,
      fromDate: range.from,
      toDate: range.to,
    },
    candidates,
    reported: candidates.map((c) => c.sources[0].sourceKey),
    // A full row limit cut the list: a missing page may only be beyond it.
    judged: full ? ["signal:bot-errors:"] : [],
    cleared: full
      ? await clearedBotErrors({
          projectId,
          siteId: site.id,
          host,
          range,
          botIds,
        })
      : [],
  };
}
