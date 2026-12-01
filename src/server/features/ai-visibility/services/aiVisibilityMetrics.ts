import { groupByProp, sortBy } from "remeda";
import {
  ENGINE_WEIGHTS,
  ENGINE_WEIGHTS_AS_OF,
  ENGINE_WEIGHTS_SOURCE,
} from "@/shared/ai-engine-weights";
import { AI_ENGINE_LABELS } from "@/shared/ai-visibility";
import {
  aiDayWindow,
  type AiBrandRank,
  type AiVisibilityMetricRow,
  type AiVisibilityMetrics,
  type AiVisibilityMovers,
} from "@/shared/ai-visibility-metrics";
import { AppError } from "@/server/lib/errors";
import {
  aiEngineSchema,
  type AiMetricsInput,
  type AiMoversInput,
} from "@/types/schemas/ai-visibility";
import {
  countWindowRuns,
  getBrandVisibilityTallies,
  getMetricTallies,
  listPromptLabels,
} from "../repositories/aiVisibilityMetricsRepository";
import { loadAiPromptChanges } from "./aiVisibilityTrend";

/** Both periods of a movers comparison need at least this many days. */
const MIN_MOVER_DAYS = 7;
const MAX_MOVERS = 10;
const DAY_MS = 86_400_000;

type TallyRow = Awaited<ReturnType<typeof getMetricTallies>>[number];
type RowIdentity = Pick<
  AiVisibilityMetricRow,
  "key" | "label" | "engine" | "topic" | "promptId" | "promptCount"
>;

const round = (value: number) => Math.round(value * 10) / 10;
const ratio = (part: number, whole: number) =>
  whole > 0 ? round(part / whole) : null;
type CountField = Exclude<
  keyof TallyRow,
  "promptId" | "engine" | "topic" | "prompt"
>;
const sum = (rows: TallyRow[], field: CountField) =>
  rows.reduce((total, row) => total + row[field], 0);

function metricRow(identity: RowIdentity, rows: TallyRow[]) {
  const answers = sum(rows, "answered");
  const mentions = sum(rows, "mentions");
  const citations = sum(rows, "citations");
  // Reach blends per-engine visibility by usage weight, over the engines that
  // answered at least once in this group.
  let weighted = 0;
  let weights = 0;
  for (const engine of aiEngineSchema.options) {
    const engineRows = rows.filter((row) => row.engine === engine);
    const engineAnswers = sum(engineRows, "answered");
    if (engineAnswers === 0) continue;
    weighted +=
      (sum(engineRows, "mentions") / engineAnswers) *
      100 *
      ENGINE_WEIGHTS[engine];
    weights += ENGINE_WEIGHTS[engine];
  }
  return {
    ...identity,
    answers,
    mentions,
    citations,
    visibility: ratio(mentions * 100, answers),
    reachIndex: ratio(weighted, weights),
    avgPosition: ratio(sum(rows, "positionTotal"), sum(rows, "positionCount")),
    citationRate: ratio(citations * 100, answers),
    sentiment: {
      positive: sum(rows, "positive"),
      neutral: sum(rows, "neutral"),
      negative: sum(rows, "negative"),
      unassessed: sum(rows, "unassessed"),
    },
    citationQuality: {
      primary: sum(rows, "citedPrimary"),
      supporting: sum(rows, "citedSupporting"),
      passing: sum(rows, "citedPassing"),
      unassessed: sum(rows, "citedUnassessed"),
    },
  } satisfies AiVisibilityMetricRow;
}

/** The own brand's place among the brands tracked in the window, by visibility. Ties share a rank. */
function brandRank(
  rows: Awaited<ReturnType<typeof getBrandVisibilityTallies>>,
): AiBrandRank | null {
  const own = rows.filter((row) => row.own);
  const ownAnswered = own.reduce((total, row) => total + row.answered, 0);
  if (ownAnswered === 0) return null;
  const ownRate =
    own.reduce((total, row) => total + row.mentions, 0) / ownAnswered;
  const competitors = rows.filter((row) => !row.own && row.answered > 0);
  const ahead = competitors.filter(
    (row) => row.mentions / row.answered > ownRate,
  );
  return { position: ahead.length + 1, brands: competitors.length + 1 };
}

export async function loadAiVisibilityMetrics(
  input: AiMetricsInput,
): Promise<AiVisibilityMetrics> {
  if (input.from > input.to)
    throw new AppError("VALIDATION_ERROR", "from must not be after to.");
  const { start, end } = aiDayWindow(input.from, input.to);
  const window = {
    projectId: input.projectId,
    start,
    end,
    engines: input.engines,
    topic: input.topic,
  };
  const [rows, runs, brandRows] = await Promise.all([
    getMetricTallies(window),
    countWindowRuns(window),
    getBrandVisibilityTallies(window),
  ]);

  const byEngine = aiEngineSchema.options.flatMap((engine) => {
    const engineRows = rows.filter((row) => row.engine === engine);
    if (engineRows.length === 0) return [];
    return [
      metricRow(
        { key: engine, label: AI_ENGINE_LABELS[engine], engine },
        engineRows,
      ),
    ];
  });
  const byTopic = sortBy(
    Object.entries(groupByProp(rows, "topic")).map(([topic, topicRows]) =>
      metricRow(
        {
          key: topic,
          label: topic,
          topic,
          promptCount: new Set(topicRows.map((row) => row.promptId)).size,
        },
        topicRows,
      ),
    ),
    (row) => row.label,
  );
  const byPrompt = sortBy(
    Object.entries(groupByProp(rows, "promptId")).map(
      ([promptId, promptRows]) =>
        metricRow(
          {
            key: promptId,
            label: promptRows[0].prompt,
            promptId,
            topic: promptRows[0].topic,
          },
          promptRows,
        ),
    ),
    (row) => row.label,
  );

  return {
    from: input.from,
    to: input.to,
    engines: aiEngineSchema.options.filter((engine) =>
      rows.some((row) => row.engine === engine && row.answered > 0),
    ),
    overall: metricRow({ key: "overall", label: "All engines" }, rows),
    brandRank: brandRank(brandRows),
    byEngine,
    byTopic,
    byPrompt,
    excludedAnswers: sum(rows, "failed"),
    runs,
    weights: { source: ENGINE_WEIGHTS_SOURCE, asOf: ENGINE_WEIGHTS_AS_OF },
  };
}

export async function loadAiVisibilityMovers(
  input: AiMoversInput,
): Promise<AiVisibilityMovers> {
  if (input.from > input.to)
    throw new AppError("VALIDATION_ERROR", "from must not be after to.");
  const { start, end, days } = aiDayWindow(input.from, input.to);
  if (days < MIN_MOVER_DAYS)
    return { eligible: false, reason: "min_7_days", movers: [] };

  const previousStart = new Date(Date.parse(start) - days * DAY_MS);
  const previousEnd = new Date(Date.parse(start) - DAY_MS);
  const previous = {
    from: previousStart.toISOString().slice(0, 10),
    to: previousEnd.toISOString().slice(0, 10),
  };
  const [previousRuns, allChanges] = await Promise.all([
    countWindowRuns({
      projectId: input.projectId,
      start: previousStart.toISOString(),
      end: start,
      engines: input.engines,
    }),
    loadAiPromptChanges({
      projectId: input.projectId,
      start: previousStart.toISOString(),
      split: start,
      end,
      engines: input.engines,
    }),
  ]);
  if (previousRuns === 0)
    return {
      eligible: false,
      reason: "no_previous_runs",
      current: { from: input.from, to: input.to },
      previous,
      movers: [],
    };
  const changes = allChanges.filter((change) => change.delta !== 0);
  const top = sortBy(changes, [
    (change) => Math.abs(change.delta),
    "desc",
  ]).slice(0, MAX_MOVERS);
  const labels = await listPromptLabels(
    input.projectId,
    top.map((change) => change.promptId),
  );

  return {
    eligible: true,
    current: { from: input.from, to: input.to },
    previous,
    movers: top.flatMap((change) => {
      const label = labels.find((row) => row.id === change.promptId);
      if (!label) return [];
      return [{ ...change, text: label.text, topic: label.topic }];
    }),
  };
}
