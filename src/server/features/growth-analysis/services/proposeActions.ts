// Turns what an analysis collected into at most ten new or returned actions,
// and links the run to the actions it ranks. Rules only: no model call.
import { groupBy, sortBy } from "remeda";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { mergeByKey } from "@/server/features/growth-actions/services/importFindings";
import { planAction } from "@/server/features/growth-actions/services/planAction";
import { upsertCandidates } from "@/server/features/growth-actions/services/syncActions";
import {
  isSourceRemoved,
  type ActionActor,
  type ActionCandidate,
  type StoredAction,
  type StoredSource,
} from "@/server/features/growth-actions/types";
import { GrowthAnalysisRepository } from "@/server/features/growth-analysis/repositories/GrowthAnalysisRepository";
import { scoreAction } from "@/shared/growth-scoring";
import {
  EFFORT_LEVELS,
  OPPORTUNITY_LEVELS,
  type EffortLevel,
  type OpportunityLevel,
} from "@/types/schemas/growthActions";
import type {
  AnalysisOutcome,
  AnalysisTextSource,
} from "@/types/schemas/growthAnalysis";
import { ruleSummary } from "./analysisText";
import type { Collected } from "./signalCandidate";

const MAX_PROPOSALS = 10;
const MAX_TOP_STEPS = 3;
const SETUP_PREFIX = "signal:setup:";

type Ranked = {
  dedupeKey: string;
  score: number | null;
  opportunity: OpportunityLevel;
  effort: EffortLevel;
};

/** The order of an analysis and of Tasks. */
const bestFirst = <T extends Ranked>(rows: T[]): T[] =>
  sortBy(
    rows,
    [(row) => row.score ?? -Infinity, "desc"],
    (row) => OPPORTUNITY_LEVELS.indexOf(row.opportunity),
    (row) => EFFORT_LEVELS.indexOf(row.effort),
    (row) => row.dedupeKey,
  );

function rate(candidate: ActionCandidate): Ranked {
  const { dedupeKey, effort, factors } = candidate;
  return { dedupeKey, effort, ...scoreAction({ ...candidate, ...factors }) };
}

const isActive = ({ status }: StoredAction) =>
  status === "proposed" || status === "open" || status === "in_progress";

/** Judged by the analysis alone. The import judges the topic of a decided action. */
const isOwnSource = (action: StoredAction, source: StoredSource) =>
  source.kind === "analysis_signal" ||
  (source.kind === "topic" &&
    (action.status === "proposed" || action.status === "no_longer_applies"));

/**
 * The import decides about this action. Two judges would make its factors flip
 * between sync and analysis, and so return a dismissed action on unchanged
 * data. A finished or dismissed action stays the import's also after its
 * finding is gone: a signal lags weeks behind the fix. An Optimize action
 * collects different problems of one page, so there the analysis still attaches
 * its signal and evidence, and the import keeps rating, text and targets.
 */
const isCovered = (action: StoredAction, sources: StoredSource[]) =>
  sources.some(
    (source) =>
      !isOwnSource(action, source) &&
      !isSourceRemoved(source) &&
      (source.state === "open" ||
        source.state === "closed" ||
        action.status === "dismissed" ||
        action.status === "done" ||
        action.status === "measured"),
  );

/** The analysis itself reports this action's problem now. */
const isSignalled = (action: StoredAction, sources: StoredSource[]) =>
  !isCovered(action, sources) &&
  sources.some(
    (source) => isOwnSource(action, source) && source.state === "open",
  );

/** From the stored rows, so a retry of the step gives the same answer. */
function outcomeOf(
  action: StoredAction,
  sources: StoredSource[],
  since: string,
): AnalysisOutcome {
  if (action.createdAt >= since)
    return action.origin === "analysis" ? "new" : "existing";
  // Only the system moves an action to proposed.
  const returned =
    (action.statusChangedAt ?? "") >= since &&
    (action.status === "proposed" || action.returnReason !== null);
  return returned && isSignalled(action, sources) ? "returned" : "existing";
}

/** The stored action as a candidate that changes none of its fields. */
function unchanged(action: StoredAction) {
  const { factorDemand: demand, factorGap: gap, smallSample } = action;
  const factors = { demand, gap, business: action.factorBusiness };
  // The stored score may come from another effort than the one a user sees.
  const effort = [action.effort, ...EFFORT_LEVELS].find(
    (level) =>
      scoreAction({ ...factors, smallSample, effort: level }).score ===
      action.score,
  );
  return {
    ...action,
    contentItemId: undefined,
    effort: effort ?? action.effort,
    factors,
    targets: [],
    evidence: [],
  };
}

/** The stored action as a candidate that changes nothing but this source. */
function sourceVerdict(
  action: StoredAction,
  source: StoredSource,
  state: "resolved" | "withdrawn",
): ActionCandidate {
  return {
    ...unchanged(action),
    sources: [
      {
        ...source,
        topicId: source.topicId ?? undefined,
        state,
        closedAs: null,
        seenAt: source.lastSeenAt,
      },
    ],
  };
}

type Verdicts = {
  judged: string[];
  reported: Set<string>;
  cleared: Set<string>;
};

/**
 * What became of stored own sources that this run no longer reports. Only a
 * measured fix resolves one: a signal that is merely gone proves nothing, so it
 * is withdrawn. A kept content action is solved only by its published article,
 * so there a measured fix withdraws the signal too.
 */
function sourceVerdicts(
  action: StoredAction,
  sources: StoredSource[],
  { judged, reported, cleared }: Verdicts,
): ActionCandidate[] {
  const needsArticle =
    action.type === "content" &&
    (action.status === "open" || action.status === "in_progress");
  return sources.flatMap((source) => {
    const { kind, sourceKey, state } = source;
    if (reported.has(sourceKey)) return [];
    if (sourceKey.startsWith(SETUP_PREFIX)) {
      return state === "open" ? sourceVerdict(action, source, "resolved") : [];
    }
    if (kind === "analysis_signal" && cleared.has(sourceKey) && !needsArticle) {
      return state !== "resolved"
        ? sourceVerdict(action, source, "resolved")
        : [];
    }
    if (!isActive(action) || !isOwnSource(action, source)) return [];
    const gone =
      state === "open" && judged.some((prefix) => sourceKey.startsWith(prefix));
    return gone ? sourceVerdict(action, source, "withdrawn") : [];
  });
}

type ProposeInput = {
  projectId: string;
  analysis: {
    id: string;
    createdAt: string;
    instanceId: string;
    summarySource: AnalysisTextSource | null;
  };
  collected: Collected[];
  /** The setup signals that are open now; a stored one not listed is resolved. */
  setup: ActionCandidate[];
  actor: ActionActor;
};

/**
 * Safe to repeat: the same data gives the same actions in the same order.
 * `modelTextIds` are the linked proposals a model may still describe.
 */
export async function proposeActions(
  input: ProposeInput,
): Promise<{ modelTextIds: string[] }> {
  const { projectId, analysis, actor } = input;
  const now = new Date().toISOString();
  const hasModelText = new Set(
    await GrowthAnalysisRepository.listModelTextActionIds(projectId),
  );
  await upsertCandidates(
    projectId,
    await selectCandidates(input, hasModelText, now),
    { origin: "analysis", actor, maxNew: MAX_PROPOSALS, now },
  );
  return linkActions(projectId, analysis, hasModelText);
}

/** The candidates to write: refreshes, verdicts, and what gets one of the ten slots. */
async function selectCandidates(
  { projectId, analysis, collected, setup, actor }: ProposeInput,
  hasModelText: Set<string>,
  now: string,
): Promise<ActionCandidate[]> {
  const [actions, sources] = await Promise.all([
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
  ]);
  const actionByKey = new Map(actions.map((a) => [a.dedupeKey, a]));
  const ownerOf = new Map(sources.map((s) => [s.sourceKey, s.actionId]));
  const sourcesByAction = groupBy(sources, (s) => s.actionId);
  const sourcesOf = (action: StoredAction) => sourcesByAction[action.id] ?? [];

  const offered = [...collected.flatMap((row) => row.candidates), ...setup];
  const found = offered.flatMap((candidate) => {
    const stored = actionByKey.get(candidate.dedupeKey);
    // Sources are never moved: the upsert would drop this one.
    const isElsewhere = candidate.sources.some(
      ({ sourceKey: key }) =>
        ownerOf.has(key) && ownerOf.get(key) !== stored?.id,
    );
    if (isElsewhere || candidate.evidence.length === 0) return [];
    if (!stored) return candidate;
    if (isCovered(stored, sourcesOf(stored))) {
      const attaches =
        stored.type === "optimize" &&
        candidate.sources.every(
          (source) =>
            source.kind === "analysis_signal" &&
            (isActive(stored) || ownerOf.has(source.sourceKey)),
        );
      if (!attaches) return [];
      const { sources: signals, evidence } = candidate;
      return { ...unchanged(stored), sources: signals, evidence };
    }
    return hasModelText.has(stored.id)
      ? { ...candidate, title: stored.title, reason: stored.reason }
      : candidate;
  });
  const judged = collected.flatMap((row) => row.judged);
  const reported = new Set([
    ...collected.flatMap((row) => row.reported),
    ...setup.flatMap((row) => row.sources.map((s) => s.sourceKey)),
  ]);
  const cleared = new Set(collected.flatMap((row) => row.cleared ?? []));
  const verdicts = actions.flatMap((action) =>
    sourceVerdicts(action, sourcesOf(action), { judged, reported, cleared }),
  );
  const merged = mergeByKey([...found, ...verdicts]);

  // New and returned actions compete with the open proposals, so that a repeat
  // on the same data does not add the eleventh best.
  const entrants = merged.filter((candidate) => {
    const stored = actionByKey.get(candidate.dedupeKey);
    if (!stored) return true;
    const ctx = { origin: "analysis", now, actor } as const;
    const plan = planAction(stored, sourcesOf(stored), candidate, ctx);
    const reason = plan?.status?.reason;
    return reason === "reappeared" || reason === "opportunity_rose";
  });
  const entrantKeys = new Set(entrants.map((row) => row.dedupeKey));
  const fresh = new Map(merged.map((row) => [row.dedupeKey, rate(row)]));
  const ended = new Set(verdicts.map((row) => row.sources[0].sourceKey));
  const remainingOf = (action: StoredAction) =>
    sourcesOf(action).filter((source) => !ended.has(source.sourceKey));
  const holders = actions.filter(
    (action) =>
      action.status === "proposed" && isSignalled(action, remainingOf(action)),
  );
  // What an earlier attempt of this run already used.
  const used = actions.filter(
    (action) =>
      outcomeOf(action, sourcesOf(action), analysis.createdAt) !== "existing",
  ).length;
  const admitted = new Set(
    bestFirst<Ranked>([
      ...entrants.map(rate),
      ...holders.map((action) => fresh.get(action.dedupeKey) ?? action),
    ])
      .slice(0, MAX_PROPOSALS)
      .filter((row) => entrantKeys.has(row.dedupeKey))
      .slice(0, Math.max(0, MAX_PROPOSALS - used))
      .map((row) => row.dedupeKey),
  );
  return merged.filter(
    ({ dedupeKey }) => !entrantKeys.has(dedupeKey) || admitted.has(dedupeKey),
  );
}

/** Saves the run's ranked actions and its rule summary from the stored rows. */
async function linkActions(
  projectId: string,
  analysis: ProposeInput["analysis"],
  hasModelText: Set<string>,
): Promise<{ modelTextIds: string[] }> {
  const { id, instanceId, createdAt } = analysis;
  const [actions, sources, evidence, inputs] = await Promise.all([
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
    GrowthActionRepository.listEvidence(projectId),
    GrowthAnalysisRepository.listInputs(projectId, id),
  ]);
  const sourcesByAction = groupBy(sources, (source) => source.actionId);
  const withEvidence = new Set(evidence.map((row) => row.actionId));
  const ranked = bestFirst(
    actions.flatMap((action) => {
      const { score } = action;
      if (!isActive(action) || score === null || !withEvidence.has(action.id))
        return [];
      const own = sourcesByAction[action.id] ?? [];
      const outcome = outcomeOf(action, own, createdAt);
      const proposal =
        outcome !== "existing" ||
        (action.status === "proposed" && isSignalled(action, own));
      return [{ ...action, score, outcome, proposal }];
    }),
  );
  // The run's proposals first, then the best of the rest.
  const listed = new Set(
    sortBy(ranked, (row) => (row.proposal ? 0 : 1)).slice(0, MAX_PROPOSALS),
  );
  const linked = ranked.filter(
    (row, i) => i < MAX_TOP_STEPS || listed.has(row),
  );
  const links = linked.map((row, i) => ({
    actionId: row.id,
    rank: i + 1,
    // The three best overall are always linked, so they come first.
    topStep: i < MAX_TOP_STEPS ? i + 1 : null,
    outcome: row.outcome,
    title: row.title,
    score: row.score,
    opportunity: row.opportunity,
    textSource: hasModelText.has(row.id)
      ? ("model" as const)
      : ("rule" as const),
  }));
  await GrowthAnalysisRepository.saveLinks(projectId, id, instanceId, links);
  if (analysis.summarySource !== "model") {
    await GrowthAnalysisRepository.saveSummary(projectId, id, instanceId, {
      summary: ruleSummary({ inputs, actions: links }),
      source: "rule",
    });
  }
  return {
    modelTextIds: linked
      .filter(
        (row) =>
          row.origin === "analysis" &&
          row.status === "proposed" &&
          row.textEditedAt === null &&
          !hasModelText.has(row.id),
      )
      .slice(0, MAX_PROPOSALS)
      .map((row) => row.id),
  };
}
