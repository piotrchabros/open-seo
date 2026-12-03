// Reads stored AI answers: gaps to competitors and drops in visibility or citations.
import { groupBy, sortBy } from "remeda";
import {
  countWindowRuns,
  getMetricTallies,
  getPromptBrandTallies,
} from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { loadAiVisibilityMetrics } from "@/server/features/ai-visibility/services/aiVisibilityMetrics";
import { loadAiPromptChanges } from "@/server/features/ai-visibility/services/aiVisibilityTrend";
import { ContentRepository } from "@/server/features/content/repositories/ContentRepository";
import { clamp } from "@/server/features/growth-actions/services/auditFindings";
import { isLive } from "@/server/features/growth-actions/services/contentFindings";
import { promptVisibility } from "@/server/features/growth-actions/services/importFindings";
import type { ActionCandidate } from "@/server/features/growth-actions/types";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
import { PromptClassificationRepository } from "@/server/features/prompt-intelligence/repositories/PromptClassificationRepository";
import {
  actionKeyContentPrompt,
  actionKeyOptimize,
  actionUrlKey,
} from "@/shared/action-keys";
import { aiEngineList } from "@/shared/ai-visibility";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import { clearedDrops, MIN_DROP, SMALL_SAMPLE_ANSWERS } from "./aiDropRecovery";
import { loadPageKeys } from "./pageKeys";
import {
  loadSignals,
  referenceRow,
  type SignalEvidence,
} from "./signalEvidence";
import {
  ANALYSIS_WINDOW_DAYS,
  DAY_MS,
  signalCandidate,
  type CollectContext,
  type Collected,
} from "./signalCandidate";

const MAX_CANDIDATES = 25;
const MIN_COMPETITOR_MENTIONS = 2;
const MOVER_LIMIT = 10;

const WRITE_STEPS =
  "1. Open the prompt in AI visibility and read the answers.\n2. Create an article for this prompt in Content.\n3. Answer the prompt in the first paragraph, then add the details only your company can give.\n4. Review the draft and publish it on your site.";
const OPTIMIZE_STEPS =
  "1. Open the prompt in AI visibility and read the answers.\n2. Compare your page with the pages the answers cite.\n3. Add the missing facts, examples and direct answers.\n4. Publish the new version at the same URL.";

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const percent = (value: number) => `${Math.round(value)}%`;

type Drop = {
  promptId: string;
  kind: "visibility-drop" | "citation-drop";
  label: string;
  before: number;
  after: number;
};

export async function readAiVisibility(
  projectId: string,
  ctx: CollectContext,
): Promise<Collected> {
  const now = Date.parse(ctx.now);
  const current = {
    from: utcDay(now - (ANALYSIS_WINDOW_DAYS - 1) * DAY_MS),
    to: utcDay(now),
  };
  const previous = {
    from: utcDay(now - (2 * ANALYSIS_WINDOW_DAYS - 1) * DAY_MS),
    to: utcDay(now - ANALYSIS_WINDOW_DAYS * DAY_MS),
  };
  const input = {
    source: "ai_visibility",
    fromDate: current.from,
    toDate: current.to,
  } as const;
  const none = (status: "missing" | "empty", rowCount: number | null) => ({
    input: { ...input, status, rowCount },
    candidates: [],
    reported: [],
    judged: [],
  });

  const everRan = await countWindowRuns({
    projectId,
    start: new Date(0).toISOString(),
    end: new Date(now + DAY_MS).toISOString(),
  });
  if (everRan === 0) return none("missing", null);

  const { start: split, end } = aiDayWindow(current.from, current.to);
  const [
    metrics,
    before,
    changes,
    tallies,
    engineTallies,
    previousTallies,
    signals,
    prompts,
    competitors,
    items,
    keys,
  ] = await Promise.all([
    loadAiVisibilityMetrics({ projectId, ...current }),
    loadAiVisibilityMetrics({ projectId, ...previous }),
    loadAiPromptChanges({
      projectId,
      start: aiDayWindow(previous.from, previous.to).start,
      split,
      end,
    }),
    getPromptBrandTallies({ projectId, start: split, end }),
    getMetricTallies({ projectId, start: split, end }),
    getMetricTallies({ projectId, ...aiDayWindow(previous.from, previous.to) }),
    loadSignals(projectId),
    PromptClassificationRepository.listForProject(projectId),
    ProjectContextRepository.listCompetitors(projectId),
    ContentRepository.listForRules(projectId),
    loadPageKeys(projectId),
  ]);
  if (metrics.overall.answers === 0) return none("empty", 0);

  const tracked = new Set(competitors.map((row) => row.domain));
  const live = new Map(
    prompts.filter((p) => !p.archived).map((p) => [p.id, p]),
  );
  const answersOf = new Map(
    metrics.byPrompt.flatMap((row) =>
      row.promptId ? [[row.promptId, row.answers] as const] : [],
    ),
  );
  const enginesByPrompt = groupBy(
    engineTallies.filter((row) => row.answered > 0),
    (row) => row.promptId,
  );
  const talliesByPrompt = groupBy(
    tallies.filter((row) => row.own || tracked.has(row.domain)),
    (row) => row.promptId,
  );
  const previousByPrompt = groupBy(previousTallies, (row) => row.promptId);
  const seenAt = `${current.to}T00:00:00.000Z`;

  const found: { sourceKey: string; candidate: ActionCandidate }[] = [];
  const emit = (
    promptId: string,
    sourceKey: `signal:${string}`,
    rule: {
      title: (text: string) => string;
      reason: string;
      gap: number | null;
      label: string;
      drop?: boolean;
      reference?: SignalEvidence[];
    },
    valueText: string,
    evidenceName: string,
  ) => {
    const prompt = live.get(promptId);
    if (!prompt) return;
    const priority =
      prompt.override?.priority ?? prompt.classification?.priority ?? null;
    const demand = priority === null ? null : clamp(priority / 5);
    const answers = answersOf.get(promptId) ?? 0;
    const page = sortBy(
      items.filter(
        (item) =>
          item.promptId === promptId &&
          item.revisesItemId === null &&
          isLive(item.status) &&
          item.publicationUrl,
      ),
      (item) => item.id,
    ).at(0);
    const optimize = rule.drop && page?.publicationUrl ? page : null;
    const pageUrl = optimize?.publicationUrl ?? null;
    const urlKey = pageUrl ? keys.urlKeyOf(pageUrl) : null;
    const gap = rule.gap === null ? null : clamp(rule.gap);
    const candidate = signalCandidate({
      sourceKey,
      seenAt,
      label: rule.label,
      action: {
        dedupeKey: optimize
          ? actionKeyOptimize(urlKey, optimize.id)
          : actionKeyContentPrompt(promptId),
        type: optimize ? "optimize" : "content",
        theme: prompt.topic.slice(0, 80),
        title: rule.title(prompt.text).slice(0, 200),
        reason: rule.reason,
        steps: optimize ? OPTIMIZE_STEPS : WRITE_STEPS,
        effort: optimize ? "medium" : "large",
        factors: { demand, gap, business: demand },
        smallSample: answers < SMALL_SAMPLE_ANSWERS,
        targets: [
          {
            kind: "prompt",
            targetKey: `prompt:${promptId}`,
            label: prompt.text,
            promptId,
            url: null,
            keyword: null,
          },
          ...(pageUrl
            ? [
                {
                  kind: "page" as const,
                  targetKey: actionUrlKey(pageUrl) ?? pageUrl,
                  label: pageUrl,
                  promptId: null,
                  url: pageUrl,
                  keyword: null,
                },
              ]
            : []),
        ],
      },
      evidence: [
        {
          evidenceKey: evidenceName,
          kind: "metric",
          label: "AI visibility for this prompt",
          valueText,
          provenance: "measured",
          fromDate: current.from,
          observedAt: seenAt,
          sampleSize: answers,
          engines:
            aiEngineList(
              (enginesByPrompt[promptId] ?? []).map((row) => row.engine),
            ) || null,
          href: `/p/${projectId}/ai-visibility/prompts/${promptId}`,
        },
        ...(rule.reference ?? []),
      ],
    });
    found.push({ sourceKey, candidate });
  };

  // Gap: a tracked competitor is named in answers where your brand never is.
  for (const [promptId, rows] of Object.entries(talliesByPrompt)) {
    const { own, leader } = promptVisibility(rows);
    const row = rows.find((r) => !r.own && r.domain === leader?.domain);
    if (own !== 0 || !leader || !row) continue;
    if (row.mentions < MIN_COMPETITOR_MENTIONS) continue;
    const sourceKey = `signal:ai-gap:${promptId}` as const;
    emit(
      promptId,
      sourceKey,
      {
        title: (text) => `Competitors are named for "${text}", you are not`,
        reason: `${row.domain} is mentioned in ${row.mentions} of ${row.answered} answers to this prompt. Your brand is mentioned in 0 of ${rows.find((r) => r.own)?.answered ?? 0}.`,
        gap: leader.rate - own,
        label: `Competitor gap for prompt ${promptId}`,
      },
      `${row.domain} in ${row.mentions} of ${row.answered} answers, your brand in 0`,
      "competitor",
    );
  }

  // Drops: visibility from the biggest movers, citation rate from the two windows.
  const movers = sortBy(changes, [(row) => Math.abs(row.delta), "desc"]);
  const drops: Drop[] = [
    ...movers
      .slice(0, MOVER_LIMIT)
      .filter((mover) => mover.delta <= -MIN_DROP)
      .map((mover) => ({
        promptId: mover.promptId,
        kind: "visibility-drop" as const,
        label: "Mentions of your brand",
        before: mover.before,
        after: mover.after,
      })),
    ...metrics.byPrompt.flatMap((row) => {
      const old = before.byPrompt.find((r) => r.promptId === row.promptId);
      if (!row.promptId || row.citationRate === null) return [];
      if (old?.citationRate == null) return [];
      if (old.citationRate - row.citationRate < MIN_DROP) return [];
      return [
        {
          promptId: row.promptId,
          kind: "citation-drop" as const,
          label: "Citations of your site",
          before: old.citationRate,
          after: row.citationRate,
        },
      ];
    }),
  ];
  for (const drop of drops) {
    const sourceKey = `signal:${drop.kind}:${drop.promptId}` as const;
    const what =
      drop.kind === "visibility-drop"
        ? "mentioned your brand"
        : "cited your site";
    // What the prompt scored in the window before the drop, kept so a later
    // read can tell when it is back at that level.
    const old = (previousByPrompt[drop.promptId] ?? []).filter(
      (row) => row.answered > 0,
    );
    const fresh: SignalEvidence = {
      evidenceKey: "reference",
      kind: "metric",
      label: `${drop.label} before the drop`,
      valueText: percent(drop.before),
      provenance: "measured",
      fromDate: previous.from,
      observedAt: `${previous.to}T00:00:00.000Z`,
      sampleSize: old.reduce((sum, row) => sum + row.answered, 0),
      engines: aiEngineList(old.map((row) => row.engine)) || null,
      href: `/p/${projectId}/ai-visibility/prompts/${drop.promptId}`,
    };
    emit(
      drop.promptId,
      sourceKey,
      {
        drop: true,
        title: (text) =>
          drop.kind === "visibility-drop"
            ? `Visibility fell for "${text}"`
            : `Citations fell for "${text}"`,
        reason: `${percent(drop.after)} of answers to this prompt ${what}, down from ${percent(drop.before)} in the previous 28 days.`,
        gap: drop.before > 0 ? (drop.before - drop.after) / drop.before : null,
        label: `${drop.label} fell for prompt ${drop.promptId}`,
        reference: referenceRow(signals.get(sourceKey), fresh, "higher"),
      },
      `${percent(drop.before)} before, ${percent(drop.after)} now`,
      "change",
    );
  }

  // Solved needs proof: your brand is named for the live prompt, and no answer
  // of the window failed. A drop is solved when it is back at its reference.
  const failedPrompts = new Set(
    engineTallies.flatMap((row) => (row.failed > 0 ? row.promptId : [])),
  );
  const cleared = Object.entries(talliesByPrompt).flatMap(([promptId, rows]) =>
    live.has(promptId) &&
    !failedPrompts.has(promptId) &&
    (promptVisibility(rows).own ?? 0) > 0
      ? [`signal:ai-gap:${promptId}`]
      : [],
  );
  cleared.push(
    ...(await clearedDrops({
      projectId,
      signals,
      reported: new Set(found.map((row) => row.sourceKey)),
      live,
      failedPrompts,
      window: { start: split, end },
    })),
  );

  const ranked = sortBy(
    found,
    [(row) => row.candidate.factors.gap ?? 0, "desc"],
    (row) => row.sourceKey,
  );
  return {
    input: { ...input, status: "used", rowCount: metrics.overall.answers },
    candidates: ranked.slice(0, MAX_CANDIDATES).map((row) => row.candidate),
    // Also the live prompts that fell, but not among the biggest movers.
    reported: [
      ...ranked.map((row) => row.sourceKey),
      ...movers
        .filter(
          ({ promptId, delta }) => delta <= -MIN_DROP && live.has(promptId),
        )
        .map(({ promptId }) => `signal:visibility-drop:${promptId}`),
    ],
    judged: [
      "signal:ai-gap:",
      "signal:citation-drop:",
      ...(before.runs > 0 ? ["signal:visibility-drop:"] : []),
    ],
    cleared,
  };
}
