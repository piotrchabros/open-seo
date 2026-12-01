import { groupByProp } from "remeda";
import { AppError } from "@/server/lib/errors";
import {
  aiAnswerCoverage,
  summarizeAiBrands,
} from "@/shared/ai-visibility-results";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import { resolveGoogleRedirect } from "@/shared/google-serp-url";
import { normalizeCitationUrl } from "@/shared/safe-url";
import type {
  AiAnswer,
  AiResults,
  AiRun,
  AiSentiment,
  AiSourceRow,
  AiSources,
} from "@/shared/ai-visibility";
import type {
  AiPageResultsInput,
  AiPageSourcesInput,
  AiResultsInput,
  AiSourcePeriod,
  AiSourcesInput,
} from "@/types/schemas/ai-visibility";
import {
  AiVisibilityRepository as repo,
  type ObservationRow,
  type RunRow,
} from "../repositories/AiVisibilityRepository";
import type { ObservationWithPrompt } from "../repositories/AiVisibilityRepository";
import { listSourceDomainMetrics } from "../repositories/aiSourceMetricsRepository";
import { markdownToText } from "../providers/dataforseoEvidence";
import { AiVisibilityError } from "./aiVisibilityErrors";
import { rowsFor, type Evidence } from "./aiVisibilityRows";
import {
  aiBrandNames,
  aiMentionSpans,
  ownedAiDomain,
} from "./aiVisibilityMatching";
import {
  answerGroups,
  loadWindowAnswers,
  loadWindowSources,
  searchAndSortSources,
} from "./aiVisibilityWindowResults";

export function aiRunView(
  run: RunRow,
  observations: Pick<ObservationRow, "status">[],
): AiRun {
  const completed = observations.filter((o) => o.status === "completed").length;
  const failed = observations.filter((o) => o.status === "failed").length;
  return {
    id: run.id,
    status: run.status,
    trigger: run.trigger,
    expected: observations.length,
    completed,
    failed,
    pending: observations.length - completed - failed,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    // Manual and baseline runs collect live answers, which arrive within seconds.
    pollAfterSeconds: run.trigger === "scheduled" ? 20 : 5,
  };
}

type ResultSetInput = Omit<AiResultsInput, "cursor" | "limit"> & {
  brand?: string;
  sentiment?: AiSentiment;
};

async function loadAiResultSet(rawInput: ResultSetInput) {
  const input = {
    ...rawInput,
    runId: rawInput.runId ?? undefined,
    topic: rawInput.topic ?? undefined,
    engines: rawInput.engines ?? undefined,
    promptId: rawInput.promptId ?? undefined,
  };
  if (input.includeHistory && !input.promptId)
    throw new AiVisibilityError(
      "PROMPT_REQUIRED",
      "Provide promptId when requesting answer history.",
    );
  const runs = await repo.listRuns(
    input.projectId,
    input.includeHistory ? 50 : 20,
  );
  let run = input.runId
    ? await repo.getRun(input.projectId, input.runId)
    : ((await repo.getLatestScheduledRun(input.projectId)) ?? runs[0] ?? null);
  if (input.runId && !run)
    throw new AiVisibilityError(
      "RUN_NOT_FOUND",
      "This run is not available in the selected project.",
    );
  if (input.includeHistory && !input.runId) run = runs[0] ?? null;
  const runIds =
    input.includeHistory && !input.runId
      ? runs.map((r) => r.id)
      : run
        ? [run.id]
        : [];
  const observations = await repo.getObservations(runIds, input.promptId);
  const scoped = observations.filter(
    (o) =>
      (!input.topic || o.topic === input.topic) &&
      (!input.engines || input.engines.includes(o.engine)) &&
      (input.branded === "all" ||
        (input.branded === "branded" ? o.branded : !o.branded)),
  );
  const evidence = await repo.getEvidence(scoped.map((o) => o.id));
  const rows = rowsFor(scoped, evidence);
  // A gap: a competitor appears where your brand is neither named nor cited.
  // The brand, sentiment and gap rules are mirrored in aiResultsWindowRepository.ts.
  const { brand, sentiment } = input;
  const filtered = rows.filter((row) => {
    if (input.competitorGap) {
      const own = row.brands.find((b) => b.own);
      const gap =
        !!own &&
        !own.mentioned &&
        !own.cited &&
        row.brands.some((b) => !b.own && (b.mentioned || b.cited));
      if (!gap) return false;
    }
    if ((!brand || brand === "any") && !sentiment) return true;
    return row.brands.some(
      (b) =>
        b.mentioned &&
        (!brand ||
          brand === "any" ||
          (brand === "own" ? b.own : b.domain === brand)) &&
        (!sentiment || b.sentiment === sentiment),
    );
  });
  const result = {
    runId: run?.id ?? null,
    run: run
      ? aiRunView(
          run,
          observations.filter((o) => o.runId === run.id),
        )
      : null,
    rows: filtered,
    totalCount: filtered.length,
    summaries: summarizeAiBrands(filtered),
    coverage: aiAnswerCoverage(rows),
    appliedFilters: {
      topic: input.topic,
      engines: input.engines,
      competitorGap: input.competitorGap,
      branded: input.branded,
    },
    truncated: input.includeHistory && runs.length === 50,
  };
  return { result, runs, run, observations: scoped, evidence };
}

function resultPage(
  result: Awaited<ReturnType<typeof loadAiResultSet>>["result"],
  input: AiResultsInput,
): AiResults {
  const offset = Number(input.cursor ?? 0);
  return {
    ...result,
    rows: result.rows.slice(offset, offset + input.limit),
    nextCursor:
      offset + input.limit < result.totalCount
        ? String(offset + input.limit)
        : null,
  };
}

export async function loadAiResults(input: AiResultsInput): Promise<AiResults> {
  const { result } = await loadAiResultSet(input);
  return resultPage(result, input);
}

/**
 * App reads: up to limit rows of the bounded set in one call, with history
 * metadata. With from and to, every run in the dates is read in SQL. The MCP
 * results contract remains paged.
 */
export async function loadAiPageResults(input: AiPageResultsInput) {
  const { from, to, ...rest } = input;
  if (from && to && from > to)
    throw new AppError("VALIDATION_ERROR", "from must not be after to.");
  if (from && to && !input.runId && !input.includeHistory)
    return loadWindowAnswers(input, aiDayWindow(from, to));
  const { result, runs } = await loadAiResultSet(rest);
  const rows = result.rows.slice(0, input.limit);
  const groups = answerGroups(
    rows.map((row) => {
      const run = runs.find((r) => r.id === row.runId);
      return {
        row,
        date: (row.collectedAt ?? run?.createdAt ?? "").slice(0, 10),
      };
    }),
  );
  return {
    ...result,
    rows,
    groups,
    historyRuns: input.includeHistory
      ? runs.map(({ id, createdAt, trigger }) => ({ id, createdAt, trigger }))
      : [],
  };
}

const ANSWER_LIMIT = 24_000;

export async function loadAiAnswer(
  input: { projectId: string; observationId: string },
  { full = false } = {},
): Promise<AiAnswer> {
  const observation = await repo.getObservation(input.observationId);
  const run = observation
    ? await repo.getRun(input.projectId, observation.runId)
    : null;
  if (!observation || !run)
    throw new AiVisibilityError(
      "ANSWER_NOT_FOUND",
      "This answer is not available in the selected project.",
    );
  return answerView(
    observation,
    run,
    await repo.getEvidence([observation.id]),
    full,
  );
}

/** Every answer of one run in full, from a single result-set read. */
export async function loadAiFullAnswers(input: AiResultsInput) {
  const { result, run, observations, evidence } = await loadAiResultSet(input);
  const sources = groupByProp(evidence.sources, "observationId");
  const matches = groupByProp(evidence.matches, "observationId");
  // Rows carry the competitor-gap filter; observations do not.
  const rowIds = new Set(result.rows.map((row) => row.id));
  const answers = run
    ? observations
        .filter((observation) => rowIds.has(observation.id))
        .map((observation) =>
          answerView(
            observation,
            run,
            {
              sources: sources[observation.id] ?? [],
              matches: matches[observation.id] ?? [],
            },
            true,
          ),
        )
    : [];
  return { result, answers };
}

function answerView(
  observation: ObservationWithPrompt,
  run: RunRow,
  evidence: Evidence,
  full: boolean,
): AiAnswer {
  const row = rowsFor([observation], evidence)[0];
  const markdown = observation.answerMarkdown;
  const answerText = markdown ? markdownToText(markdown) : null;
  const limit = full ? Infinity : ANSWER_LIMIT;
  return {
    observation: row,
    answerText: answerText?.slice(0, limit) ?? null,
    answerMarkdown: markdown?.slice(0, limit) ?? null,
    sources: evidence.sources.map(({ url, domain, title, position }) => ({
      url,
      domain,
      title,
      position,
    })),
    // Highlights are worked out for the open answer, not stored.
    mentions: answerText
      ? row.brands
          .filter((b) => b.mentioned)
          .map((b) => ({
            domain: b.domain,
            spans: aiMentionSpans(answerText, aiBrandNames(b)).filter(
              (span) => span.end <= limit,
            ),
          }))
      : [],
    requestedLocationCode: run.locationCode,
    requestedLanguageCode: run.languageCode,
    truncated: (markdown?.length ?? 0) > limit,
  };
}

const PERIOD_DAYS: Record<Exclude<AiSourcePeriod, "all">, number> = {
  "7d": 7,
  "14d": 14,
  "1m": 30,
  "3m": 90,
  "6m": 180,
  "1y": 365,
};

function periodWindow(period: AiSourcePeriod) {
  const now = Date.now();
  const day = 86_400_000;
  return {
    start:
      period === "all"
        ? "0000-01-01T00:00:00.000Z"
        : new Date(now - PERIOD_DAYS[period] * day).toISOString(),
    end: new Date(now + day).toISOString(),
  };
}

export async function loadAiSources(
  input: AiSourcesInput &
    Pick<AiPageSourcesInput, "period"> &
    Partial<Pick<AiPageSourcesInput, "search" | "sort" | "order">>,
): Promise<AiSources> {
  if (input.period && !input.runId)
    return loadWindowSources(input, periodWindow(input.period));
  // Pagination belongs to the source aggregation, never the underlying answers.
  const { result: first, evidence } = await loadAiResultSet(input);
  const groups = new Map<
    string,
    {
      row: AiSourceRow;
      answers: Set<string>;
      prompts: Set<string>;
      engines: Map<AiSourceRow["engines"][number]["engine"], Set<string>>;
    }
  >();
  const observed = new Map(first.rows.map((r) => [r.id, r]));
  for (const stored of evidence.sources) {
    const answer = observed.get(stored.observationId);
    if (answer?.answerStatus !== "answered") continue;
    // Legacy rows can hold a Google redirect; credit the page it names instead.
    const resolved = resolveGoogleRedirect(stored.url);
    if (!resolved) continue;
    const url =
      resolved === stored.url
        ? stored.url
        : (normalizeCitationUrl(resolved) ?? null);
    if (!url) continue;
    const source = {
      ...stored,
      url,
      domain: url === stored.url ? stored.domain : new URL(url).hostname,
    };
    const own = answer.brands.find((b) => b.own);
    const ownership =
      own && ownedAiDomain(source.domain, own.domain)
        ? "own"
        : answer.brands.some(
              (b) => !b.own && ownedAiDomain(source.domain, b.domain),
            )
          ? "competitor"
          : "other";
    if (input.ownership !== "all" && input.ownership !== ownership) continue;
    const key = input.groupBy === "domain" ? source.domain : source.url;
    const group = groups.get(key) ?? {
      row: {
        key,
        url: input.groupBy === "url" ? source.url : null,
        domain: source.domain,
        title: input.groupBy === "url" ? source.title : null,
        ownership,
        answerCount: 0,
        promptCount: 0,
        promptIds: [],
        engines: [],
        observationIds: [],
        truncated: false,
      },
      answers: new Set<string>(),
      prompts: new Set<string>(),
      engines: new Map<AiSourceRow["engines"][number]["engine"], Set<string>>(),
    };
    group.answers.add(answer.id);
    group.prompts.add(answer.promptId);
    const engineAnswers = group.engines.get(answer.engine) ?? new Set<string>();
    engineAnswers.add(answer.id);
    group.engines.set(answer.engine, engineAnswers);
    groups.set(key, group);
  }
  const rows = [...groups.values()].map((g) => ({
    ...g.row,
    answerCount: g.answers.size,
    promptCount: g.prompts.size,
    promptIds: [...g.prompts],
    engines: [...g.engines].map(([engine, answers]) => ({
      engine,
      answerCount: answers.size,
    })),
    observationIds: [...g.answers].slice(0, 20),
    truncated: g.answers.size > 20,
  }));
  // Visits & DR are loaded by an explicit paid action; reads only join the cache.
  const metrics = new Map(
    (await listSourceDomainMetrics(input.projectId)).map((m) => [m.domain, m]),
  );
  for (const row of rows) {
    const cached = metrics.get(row.domain);
    if (!cached) continue;
    row.monthlyVisits = cached.monthlyVisits;
    row.domainRating = cached.domainRating;
  }
  const sorted = searchAndSortSources(rows, input);
  const offset = Number(input.cursor ?? 0);
  return {
    runId: first.runId,
    rows: sorted.slice(offset, offset + input.limit),
    totalCount: sorted.length,
    nextCursor:
      offset + input.limit < sorted.length
        ? String(offset + input.limit)
        : null,
    coverage: first.coverage,
    appliedFilters: { ...first.appliedFilters, ownership: input.ownership },
    groupBy: input.groupBy,
    truncated: first.truncated,
  };
}
