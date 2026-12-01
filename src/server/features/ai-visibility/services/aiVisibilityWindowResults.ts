import { groupBy, groupByProp, sort } from "remeda";
import { summarizeAiBrands } from "@/shared/ai-visibility-results";
import type {
  AiAnswer,
  AiAnswerGroup,
  AiSourceRow,
  AiSources,
} from "@/shared/ai-visibility";
import type {
  AiPageResultsInput,
  AiPageSourcesInput,
  AiSourcesInput,
} from "@/types/schemas/ai-visibility";
import { AiVisibilityRepository as repo } from "../repositories/AiVisibilityRepository";
import { listSourceDomainMetrics } from "../repositories/aiSourceMetricsRepository";
import {
  aggregateWindowSources,
  countWindowCoverage,
  listWindowAnswers,
  listWindowBrandDomains,
  listWindowSourcePrompts,
} from "../repositories/aiResultsWindowRepository";
import { ownedAiDomain } from "./aiVisibilityMatching";
import { rowsFor } from "./aiVisibilityRows";

// Dated answers and period sources read every run in the window in SQL. The
// brand, sentiment and gap filters mirror loadAiResultSet's row filter.

// A dated read returns the newest answers up to this many; totalCount is exact.
const WINDOW_ANSWER_LIMIT = 300;

export function answerGroups(
  items: { row: AiAnswer["observation"]; date: string }[],
): AiAnswerGroup[] {
  const grouped = groupBy(items, ({ row, date }) => `${date}|${row.promptId}`);
  return sort(
    Object.values(grouped).map((group) => ({
      date: group[0].date,
      promptId: group[0].row.promptId,
      prompt: group[0].row.prompt,
      topic: group[0].row.topic,
      rows: group.map((i) => i.row),
    })),
    (a, b) => b.date.localeCompare(a.date) || a.prompt.localeCompare(b.prompt),
  );
}

export async function loadWindowAnswers(
  input: AiPageResultsInput,
  { start, end }: { start: string; end: string },
) {
  const window = {
    projectId: input.projectId,
    start,
    end,
    topic: input.topic ?? undefined,
    engines: input.engines ?? undefined,
    promptId: input.promptId ?? undefined,
    branded: input.branded,
    competitorGap: input.competitorGap,
  };
  const limit = Math.min(
    input.limit ?? WINDOW_ANSWER_LIMIT,
    WINDOW_ANSWER_LIMIT,
  );
  const [{ observations, totalCount }, coverage] = await Promise.all([
    listWindowAnswers({
      ...window,
      brand: input.brand,
      sentiment: input.sentiment,
      limit,
    }),
    countWindowCoverage({ ...window, competitorGap: false }),
  ]);
  const rows = rowsFor(
    observations,
    await repo.getEvidence(observations.map((o) => o.id)),
  );
  const runCreatedAt = new Map(observations.map((o) => [o.id, o.runCreatedAt]));
  const groups = answerGroups(
    rows.map((row) => ({
      row,
      date: (row.collectedAt ?? runCreatedAt.get(row.id) ?? "").slice(0, 10),
    })),
  );
  return {
    runId: rows[0]?.runId ?? null,
    run: null,
    rows,
    totalCount,
    // Covers the returned rows only.
    summaries: summarizeAiBrands(rows),
    coverage,
    appliedFilters: {
      topic: input.topic,
      engines: input.engines,
      competitorGap: input.competitorGap,
      branded: input.branded,
    },
    truncated: totalCount > rows.length,
    groups,
    historyRuns: [],
  };
}

function sourceOwnership(
  domain: string,
  brands: { domain: string; own: boolean }[],
): AiSourceRow["ownership"] {
  if (brands.some((b) => b.own && ownedAiDomain(domain, b.domain)))
    return "own";
  if (brands.some((b) => !b.own && ownedAiDomain(domain, b.domain)))
    return "competitor";
  return "other";
}

type SourceListOptions = Partial<
  Pick<AiPageSourcesInput, "search" | "sort" | "order">
>;

/** Search, then sort, source rows before they are paged. */
export function searchAndSortSources(
  rows: AiSourceRow[],
  { search, sort: by = "answers", order = "desc" }: SourceListOptions,
): AiSourceRow[] {
  const needle = search?.trim().toLowerCase();
  const matched = needle
    ? rows.filter((r) =>
        [r.url ?? r.key, r.domain, r.title ?? ""].some((v) =>
          v.toLowerCase().includes(needle),
        ),
      )
    : rows;
  const dir = order === "asc" ? 1 : -1;
  const number = (r: AiSourceRow) =>
    by === "visits" ? r.monthlyVisits : r.domainRating;
  return sort(matched, (a, b) => {
    if (by === "source") return dir * a.key.localeCompare(b.key);
    if (by === "visits" || by === "rating") {
      const x = number(a);
      const y = number(b);
      // Rows without a loaded metric always sort last.
      if (x == null || y == null)
        return (x == null ? 1 : 0) - (y == null ? 1 : 0);
      if (x !== y) return dir * (x - y);
    } else if (a.answerCount !== b.answerCount) {
      return dir * (a.answerCount - b.answerCount);
    }
    return a.key.localeCompare(b.key);
  });
}

/** The period view: every run in the period is aggregated in SQL. */
export async function loadWindowSources(
  input: AiSourcesInput & SourceListOptions,
  { start, end }: { start: string; end: string },
): Promise<AiSources> {
  const window = {
    projectId: input.projectId,
    start,
    end,
    topic: input.topic ?? undefined,
    engines: input.engines ?? undefined,
    promptId: input.promptId ?? undefined,
    branded: input.branded,
    competitorGap: input.competitorGap,
  };
  const appliedFilters = {
    topic: input.topic ?? undefined,
    engines: input.engines ?? undefined,
    competitorGap: input.competitorGap,
    branded: input.branded,
    ownership: input.ownership,
  };
  const emptyCoverage = {
    expected: 0,
    completed: 0,
    noAnswer: 0,
    failed: 0,
    pending: 0,
  };
  if (window.engines?.length === 0)
    return {
      runId: null,
      rows: [],
      totalCount: 0,
      nextCursor: null,
      coverage: emptyCoverage,
      appliedFilters,
      groupBy: input.groupBy,
      truncated: false,
    };
  const [aggregated, brands, coverage, newest] = await Promise.all([
    aggregateWindowSources({ ...window, groupBy: input.groupBy }),
    listWindowBrandDomains(window),
    countWindowCoverage({ ...window, competitorGap: false }),
    repo.listRunsInWindow(input.projectId, start, end, 1),
  ]);
  const groups = new Map<
    string,
    {
      row: (typeof aggregated)[number];
      answerCount: number;
      engines: AiSourceRow["engines"];
    }
  >();
  for (const row of aggregated) {
    const group = groups.get(row.key) ?? { row, answerCount: 0, engines: [] };
    group.answerCount += row.answers;
    group.engines.push({ engine: row.engine, answerCount: row.answers });
    groups.set(row.key, group);
  }
  const owned = [...groups.values()]
    .map((g) => ({ ...g, ownership: sourceOwnership(g.row.domain, brands) }))
    .filter(
      (g) => input.ownership === "all" || input.ownership === g.ownership,
    );
  const metrics = new Map(
    (await listSourceDomainMetrics(input.projectId)).map((m) => [m.domain, m]),
  );
  const all: AiSourceRow[] = owned.map((g) => {
    const cached = metrics.get(g.row.domain);
    return {
      key: g.row.key,
      url: input.groupBy === "url" ? g.row.key : null,
      domain: g.row.domain,
      title: input.groupBy === "url" ? g.row.title : null,
      ownership: g.ownership,
      answerCount: g.answerCount,
      promptCount: 0,
      promptIds: [],
      engines: g.engines,
      // The period view does not list answer ids; the run view (MCP) does.
      observationIds: [],
      truncated: g.answerCount > 0,
      monthlyVisits: cached?.monthlyVisits,
      domainRating: cached?.domainRating,
    };
  });
  const sorted = searchAndSortSources(all, input);
  const offset = Number(input.cursor ?? 0);
  const page = sorted.slice(offset, offset + input.limit);
  const prompts = groupByProp(
    await listWindowSourcePrompts(
      { ...window, groupBy: input.groupBy },
      page.map((r) => r.key),
    ),
    "key",
  );
  const rows = page.map((r) => {
    const promptIds = (prompts[r.key] ?? []).map((p) => p.promptId);
    return { ...r, promptCount: promptIds.length, promptIds };
  });
  return {
    runId: newest[0]?.id ?? null,
    rows,
    totalCount: sorted.length,
    nextCursor:
      offset + input.limit < sorted.length
        ? String(offset + input.limit)
        : null,
    coverage,
    appliedFilters,
    groupBy: input.groupBy,
    truncated: false,
  };
}
