// Search Console and Analytics readers of the growth analysis.
import { groupBy, sortBy } from "remeda";
import { clamp } from "@/server/features/growth-actions/services/auditFindings";
import type { ActionCandidate } from "@/server/features/growth-actions/types";
import {
  PAGE_ROWS,
  searchWindow,
  sumRows,
  toMetrics,
  weigh,
} from "@/server/features/content-plan/services/topicSearchData";
import { Ga4ReportingService } from "@/server/features/ga4/services/Ga4ReportingService";
import {
  buildClickChanges,
  previousPeriod,
} from "@/server/features/gsc/searchPerformanceReport";
import {
  GscNotConnectedError,
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import { Ga4ReportError } from "@/server/lib/ga4Errors";
import type { GscSearchAnalyticsRow } from "@/server/lib/gscClient";
import { actionKeyOptimize } from "@/shared/action-keys";
import type {
  AnalysisInput,
  AnalysisSource,
} from "@/types/schemas/growthAnalysis";
import { loadPageKeys } from "./pageKeys";
import { levelOf, loadSignals, referenceRow } from "./signalEvidence";
import {
  ANALYSIS_WINDOW_DAYS,
  pageBusiness,
  signalCandidate,
  type Collected,
  type CollectContext,
} from "./signalCandidate";

const MAX_CANDIDATES = 25;
const MIN_IMPRESSIONS = 50;
const SMALL_SAMPLE_IMPRESSIONS = 100;
const STRIKING_FROM = 4;
const STRIKING_TO = 20;
const GOOD_CTR = 0.1;
const CLICK_DROP_SHARE = 0.3;
const CLICK_DROP_MIN = 10;
const POSITION_DROP = 5;

const STEPS =
  "1. Open the page and the search results it appears in.\n2. Compare it with the pages that rank above it.\n3. Improve the title, the opening answer and the missing details.\n4. Publish the new version at the same URL and check Search Console again after a few weeks.";

type Page = {
  url: string;
  clicks: number;
  impressions: number;
  /** Null without impressions, never 0. */
  position: number | null;
};
type Window = { from: string; to: string };
/** key, label, value (null = unknown), and whether it is from the earlier period. */
type Metric = [string, string, number | null, boolean];
function collected(
  source: AnalysisSource,
  status: AnalysisInput["status"],
  rowCount: number | null,
  { from: fromDate, to: toDate }: Window,
  rest: Partial<Collected> = {},
): Collected {
  return {
    input: { source, status, rowCount, fromDate, toDate },
    candidates: [],
    reported: [],
    judged: [],
    ...rest,
  };
}

/** Organic landing pages: no candidates, only each page's key-event rate (the business factor). */
export async function readAnalytics(
  projectId: string,
  ctx: CollectContext,
): Promise<Collected> {
  const window = searchWindow(ANALYSIS_WINDOW_DAYS, new Date(ctx.now));
  let rows;
  try {
    ({ rows } = await Ga4ReportingService.runReport({
      projectId,
      kind: "landing_pages",
      startDate: window.from,
      endDate: window.to,
      limit: 1000,
      offset: 0,
      channel: "organic_search",
    }));
  } catch (error) {
    if (!(error instanceof Ga4ReportError)) throw error;
    const status = error.code === "ga4_not_connected" ? "missing" : "failed";
    return collected("analytics", status, null, window);
  }
  const { urlKeyOf } = await loadPageKeys(projectId);
  const pages = new Map<string, { sessions: number; events: number }>();
  const site = { sessions: 0, events: 0 };
  for (const row of rows) {
    const landing = String(row.landingPage ?? "");
    const { sessions, sessionKeyEventRate: rate } = row;
    const urlKey = landing.startsWith("/")
      ? urlKeyOf(`https://${row.hostName}${landing}`)
      : null;
    if (
      !urlKey ||
      !sessions ||
      typeof sessions !== "number" ||
      typeof rate !== "number"
    )
      continue;
    const page = pages.get(urlKey) ?? { sessions: 0, events: 0 };
    page.sessions += sessions;
    page.events += sessions * rate;
    pages.set(urlKey, page);
    site.sessions += sessions;
    site.events += sessions * rate;
  }
  const average = site.sessions ? site.events / site.sessions : 0;
  const rates: Record<string, number> = {};
  if (average > 0) {
    for (const [urlKey, page] of pages) {
      rates[urlKey] = clamp(page.events / page.sessions / (2 * average));
    }
  }
  return collected(
    "analytics",
    rows.length ? "used" : "empty",
    rows.length,
    window,
    { rates },
  );
}

/** Search Console rows merged by URL key. */
function mergePages(
  rows: GscSearchAnalyticsRow[],
  urlKeyOf: (url: string) => string | null,
) {
  const keyed = rows.flatMap((row) => {
    const urlKey = urlKeyOf(row.keys?.[0] ?? "");
    return urlKey ? [{ urlKey, url: row.keys?.[0] ?? "", ...weigh(row) }] : [];
  });
  return new Map<string, Page>(
    Object.entries(groupBy(keyed, (row) => row.urlKey)).map(
      ([urlKey, group]) => {
        const { clicks, impressions, position } = toMetrics(sumRows(group));
        const page = { url: group[0].url, clicks, impressions, position };
        return [urlKey, impressions ? page : { ...page, position: null }];
      },
    ),
  );
}

const fmt = (value: number) => String(Math.round(value * 10) / 10);

export async function readSearchConsole(
  projectId: string,
  ctx: CollectContext,
): Promise<Collected> {
  const window = searchWindow(ANALYSIS_WINDOW_DAYS, new Date(ctx.now));
  const { startDate, endDate } = previousPeriod(window.from, window.to);
  const prevWindow = { from: startDate, to: endDate };
  let currentRows, previousRows;
  try {
    const read = ({ from, to }: Window) =>
      GscService.getPerformance({
        projectId,
        dimensions: ["page"],
        startDate: from,
        endDate: to,
        rowLimit: PAGE_ROWS,
        dataState: "final",
      }).then((result) => result.rows);
    [currentRows, previousRows] = await Promise.all([
      read(window),
      read(prevWindow),
    ]);
  } catch (error) {
    if (error instanceof GscNotConnectedError)
      return collected("search_console", "missing", null, window);
    if (!isExpectedGrantFailure(error)) throw error;
    return collected("search_console", "failed", null, window);
  }
  const { keyPageKeys, urlKeyOf } = await loadPageKeys(projectId);
  const signals = await loadSignals(projectId);
  const current = mergePages(currentRows, urlKeyOf);
  const previous = mergePages(previousRows, urlKeyOf);
  const currentFull = currentRows.length >= PAGE_ROWS;
  const bothFull = currentFull || previousRows.length >= PAGE_ROWS;

  const seenAt = `${window.to}T00:00:00.000Z`;
  const built: { impressions: number; candidate: ActionCandidate }[] = [];
  const add = (
    kind: "striking-distance" | "click-drop" | "position-drop",
    urlKey: string,
    gap: number,
    [title, reason]: [string, string],
  ) => {
    const now = current.get(urlKey);
    const was = previous.get(urlKey);
    const impressions = now?.impressions ?? 0;
    const metrics: Metric[] = [
      [
        "position",
        "Average position, last 28 days",
        now?.position ?? null,
        false,
      ],
      ["impressions", "Impressions, last 28 days", impressions, false],
      ["clicks", "Clicks, last 28 days", now?.clicks ?? 0, false],
    ];
    if (was) {
      metrics.push(
        ["previous-position", "Average position before", was.position, true],
        ["previous-clicks", "Clicks before", was.clicks, true],
      );
    }
    const url = now?.url ?? was?.url ?? null;
    const sourceKey = `signal:${kind}:${urlKey}` as const;
    // What a drop must get back to: the level of the window before it.
    const reference = [];
    if (was && kind !== "striking-distance") {
      const clicks = kind === "click-drop";
      const level = clicks ? was.clicks : was.position;
      // A cut-off read may miss a variant of the page, so it proves no level.
      const before = previousRows.length < PAGE_ROWS ? level : null;
      reference.push(
        ...referenceRow(
          signals.get(sourceKey),
          {
            evidenceKey: "reference",
            kind: "metric",
            label: clicks
              ? "Clicks before the drop"
              : "Average position before the drop",
            valueText: before === null ? null : fmt(before),
            provenance: before === null ? "missing" : "measured",
            fromDate: prevWindow.from,
            observedAt: `${prevWindow.to}T00:00:00.000Z`,
            sampleSize: was.impressions,
            engines: null,
            href: `/p/${projectId}/search-performance`,
          },
          clicks ? "higher" : "lower",
        ),
      );
    }
    const candidate = signalCandidate({
      sourceKey,
      seenAt,
      label: title,
      action: {
        dedupeKey: actionKeyOptimize(urlKey, ""),
        type: "optimize",
        theme: "Page improvements",
        title: title.slice(0, 200),
        reason,
        steps: STEPS,
        effort: "medium",
        factors: {
          demand: clamp(Math.log10(1 + impressions) / 4),
          gap,
          business: pageBusiness(urlKey, keyPageKeys, ctx.rates),
        },
        smallSample: impressions < SMALL_SAMPLE_IMPRESSIONS,
        targets: [
          {
            kind: "page",
            targetKey: urlKey,
            label: url ?? urlKey,
            promptId: null,
            url,
            keyword: null,
          },
        ],
      },
      evidence: [
        ...metrics.map(([key, label, value, earlier]) => ({
          evidenceKey: key,
          kind: "metric" as const,
          label,
          valueText: value === null ? null : fmt(value),
          provenance:
            value === null ? ("missing" as const) : ("measured" as const),
          fromDate: (earlier ? prevWindow : window).from,
          observedAt: seenAt,
          sampleSize: impressions,
          engines: null,
          href: `/p/${projectId}/search-performance`,
        })),
        ...reference,
      ],
    });
    built.push({ impressions, candidate });
  };
  for (const [urlKey, now] of current) {
    const was = previous.get(urlKey);
    const { position } = now;
    if (position === null) continue;
    if (
      position >= STRIKING_FROM &&
      position <= STRIKING_TO &&
      now.impressions >= MIN_IMPRESSIONS
    ) {
      add(
        "striking-distance",
        urlKey,
        clamp(1 - now.clicks / now.impressions / GOOD_CTR),
        [
          `Move ${urlKey} up from position ${fmt(position)}`,
          `${urlKey} averages position ${fmt(position)} in Google with ${now.impressions} impressions and ${now.clicks} clicks, so a better page can reach more searchers.`,
        ],
      );
    }
    if (
      was?.position != null &&
      was.impressions >= MIN_IMPRESSIONS &&
      position - was.position >= POSITION_DROP
    ) {
      add("position-drop", urlKey, clamp(1 - was.position / position), [
        `Win back the position of ${urlKey}`,
        `${urlKey} fell from position ${fmt(was.position)} to ${fmt(position)} between two 28-day periods.`,
      ]);
    }
  }

  // Every page over the drop threshold; one without current rows has 0 clicks.
  const drops = new Map<string, { before: number; after: number }>();
  for (const [urlKey, { clicks: before }] of previous) {
    const now = current.get(urlKey);
    const after = now?.clicks ?? 0;
    const loss = before - after;
    if (!now && bothFull) continue;
    if (loss < CLICK_DROP_MIN || loss / before < CLICK_DROP_SHARE) continue;
    drops.set(urlKey, { before, after });
  }
  // One proposal per page, from the five biggest losses of raw page rows.
  const { lost } = buildClickChanges(currentRows, previousRows, PAGE_ROWS);
  for (const urlKey of new Set(lost.map((row) => urlKeyOf(row.key)))) {
    const drop = urlKey ? drops.get(urlKey) : undefined;
    if (!urlKey || !drop) continue;
    const { before, after } = drop;
    add("click-drop", urlKey, clamp((before - after) / before), [
      `Win back the clicks of ${urlKey}`,
      `${urlKey} got ${after} clicks in the last 28 days after ${before} in the 28 days before.`,
    ]);
  }

  // Solved needs proof: the page is still measured on enough impressions and
  // ranks above the range. A drop is solved when the page is back at the level
  // of the window before the drop, within half the threshold that defined it.
  const cleared = currentFull
    ? []
    : [
        ...[...current].flatMap(([urlKey, { impressions, position }]) =>
          impressions >= MIN_IMPRESSIONS &&
          position !== null &&
          position < STRIKING_FROM
            ? [`signal:striking-distance:${urlKey}`]
            : [],
        ),
        ...[...signals].flatMap(([sourceKey, { state, evidence }]) => {
          const [, kind, urlKey] =
            /^signal:(click|position)-drop:(.*)$/.exec(sourceKey) ?? [];
          const now = urlKey ? current.get(urlKey) : undefined;
          const row = evidence.find((e) => e.evidenceKey === "reference");
          const level = levelOf(row);
          if (
            !now ||
            level === null ||
            state === "resolved" ||
            now.impressions < SMALL_SAMPLE_IMPRESSIONS
          )
            return [];
          const back =
            kind === "click"
              ? level > 0 && now.clicks >= level * (1 - CLICK_DROP_SHARE / 2)
              : now.position !== null &&
                (row?.sampleSize ?? 0) >= SMALL_SAMPLE_IMPRESSIONS &&
                now.position <= level + POSITION_DROP / 2;
          return back ? [sourceKey] : [];
        }),
      ];
  // A full read could miss a page, so what depends on it stays unjudged.
  const judged = [
    ...(currentFull ? [] : ["signal:striking-distance:"]),
    ...(bothFull ? [] : ["signal:position-drop:", "signal:click-drop:"]),
  ];
  const ranked = sortBy(
    built,
    [(row) => row.impressions, "desc"],
    (row) => row.candidate.sources[0].sourceKey,
  ).map((row) => row.candidate);
  return collected(
    "search_console",
    current.size || previous.size ? "used" : "empty",
    current.size,
    window,
    {
      candidates: ranked.slice(0, MAX_CANDIDATES),
      reported: [
        ...ranked.map((candidate) => candidate.sources[0].sourceKey),
        ...[...drops.keys()].map((urlKey) => `signal:click-drop:${urlKey}`),
      ],
      judged,
      cleared,
    },
  );
}
