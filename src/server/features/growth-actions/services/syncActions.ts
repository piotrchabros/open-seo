import { groupBy, sortBy } from "remeda";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import type { NewAction } from "@/server/features/growth-actions/repositories/growthActionInserts";
import { GrowthSettingsRepository } from "@/server/features/growth-actions/repositories/GrowthSettingsRepository";
import {
  isReported,
  SYSTEM_ACTOR,
  type ActionActor,
  type ActionCandidate,
  type ActionPlan,
} from "@/server/features/growth-actions/types";
import { scoreAction } from "@/shared/growth-scoring";
import {
  EFFORT_LEVELS,
  type GrowthActionOrigin,
} from "@/types/schemas/growthActions";
import { diffEvidence, diffTargets } from "./actionDetails";
import { captureImpactQuietly } from "./impactCapture";
import { importFindings } from "./importFindings";
import { planAction } from "./planAction";

const DUE_SYNC_BUDGET_MS = 60_000;

type UpsertResult = {
  dedupeKey: string;
  /** Null when the candidate created nothing. */
  actionId: string | null;
  outcome: "created" | "existing" | "skipped";
};

type UpsertOptions = {
  origin: GrowthActionOrigin;
  actor: ActionActor;
  /** Caps newly created actions only; existing ones always refresh. */
  maxNew?: number;
  /** The one timestamp of this sync; taken before any read. */
  now?: string;
  /** When each live content item was published, by item id. */
  publishedAt?: Map<string, string>;
};

/** An item published just now; its stored date keeps the first publication. */
type Published = { itemId: string; at: string };

/**
 * Brings the project's actions in line with its findings. Idempotent: a sync
 * that finds nothing new writes only the sync time.
 */
export async function syncActions(
  projectId: string,
  actor: ActionActor,
  published?: Published,
): Promise<void> {
  const now = new Date().toISOString();
  const { candidates, publishedAt } = await importFindings(projectId);
  // Only while the item is still live: it may have been taken back meanwhile.
  if (published && publishedAt.has(published.itemId)) {
    publishedAt.set(published.itemId, published.at);
  }
  await upsertCandidates(projectId, candidates, {
    origin: "imported",
    actor,
    now,
    publishedAt,
  });
  await GrowthSettingsRepository.setSyncedAt(projectId, now);
}

/** Logs a failure instead of throwing, so one project cannot stop the rest. */
export async function syncActionsQuietly(
  projectId: string,
  actor: ActionActor,
  published?: Published,
): Promise<void> {
  try {
    await syncActions(projectId, actor, published);
  } catch (error) {
    console.error("growth_actions.sync_failed", projectId, error);
  }
}

/** Daily: projects with kept, finished or dismissed actions, oldest sync first. */
export async function syncDueActions(): Promise<void> {
  const startedAt = Date.now();
  for (const projectId of await GrowthSettingsRepository.listDueProjects()) {
    if (Date.now() - startedAt >= DUE_SYNC_BUDGET_MS) break;
    await syncActionsQuietly(projectId, SYSTEM_ACTOR);
  }
}

/**
 * Creates the actions the candidates call for and writes what differs on the
 * stored ones. Every stored action is planned, also without a candidate, so a
 * deleted finding is noticed.
 */
export async function upsertCandidates(
  projectId: string,
  candidates: ActionCandidate[],
  opts: UpsertOptions,
): Promise<UpsertResult[]> {
  const now = opts.now ?? new Date().toISOString();
  const ctx = { ...opts, now };
  const [actions, sources, targets, evidence] = await Promise.all([
    GrowthActionRepository.listActions(projectId),
    GrowthActionRepository.listSources(projectId),
    GrowthActionRepository.listTargets(projectId),
    GrowthActionRepository.listEvidence(projectId),
  ]);
  const storedByKey = new Map(actions.map((a) => [a.dedupeKey, a]));
  const ownerOf = new Map(sources.map((s) => [s.sourceKey, s.actionId]));
  const sourcesByAction = groupBy(sources, (source) => source.actionId);
  const sorted = sortBy(candidates, (candidate) => candidate.dedupeKey);

  // Sources are never moved: one stored under another action stays there.
  const candidateByKey = new Map<string, ActionCandidate>();
  for (const candidate of sorted) {
    const actionId = storedByKey.get(candidate.dedupeKey)?.id;
    const own = candidate.sources.filter((source) => {
      const owner = ownerOf.get(source.sourceKey);
      return owner === undefined || owner === actionId;
    });
    if (own.length === candidate.sources.length) {
      candidateByKey.set(candidate.dedupeKey, candidate);
    } else if (own.length > 0) {
      candidateByKey.set(candidate.dedupeKey, { ...candidate, sources: own });
    }
  }

  let fresh = [...candidateByKey.values()].flatMap((candidate) => {
    if (storedByKey.has(candidate.dedupeKey)) return [];
    return newAction(projectId, candidate, opts, now) ?? [];
  });
  if (opts.maxNew !== undefined) {
    fresh = sortBy(
      fresh,
      [(row) => row.action.score ?? 0, "desc"],
      (row) => EFFORT_LEVELS.indexOf(row.action.effort),
      (row) => row.action.dedupeKey,
    ).slice(0, opts.maxNew);
  }
  await GrowthActionRepository.insertActions(
    fresh,
    opts.origin === "imported"
      ? { actor: SYSTEM_ACTOR, reason: "imported" }
      : { actor: opts.actor, reason: "created" },
  );

  const plans = actions.flatMap(
    (action) =>
      planAction(
        action,
        sourcesByAction[action.id] ?? [],
        candidateByKey.get(action.dedupeKey),
        ctx,
      ) ?? [],
  );
  const statusById = new Map(actions.map((a) => [a.id, a.status]));
  const noteStatus = (plan: ActionPlan) =>
    statusById.set(plan.action.id, plan.status?.to ?? plan.action.status);
  plans.forEach(noteStatus);
  const lostIds = await GrowthActionRepository.applyPlans(
    projectId,
    plans,
    now,
  );

  // A concurrent change won: plan once more from what is stored now.
  const retries: ActionPlan[] = [];
  const skipped = new Set<string>();
  for (const id of lostIds) {
    const [[action], own] = await Promise.all([
      GrowthActionRepository.listActions(projectId, id),
      GrowthActionRepository.listSources(projectId, id),
    ]);
    if (!action) {
      skipped.add(id);
      continue;
    }
    statusById.set(id, action.status);
    const plan = planAction(
      action,
      own,
      candidateByKey.get(action.dedupeKey),
      ctx,
    );
    if (!plan) continue;
    noteStatus(plan);
    retries.push(plan);
  }
  const lostAgain = await GrowthActionRepository.applyPlans(
    projectId,
    retries,
    now,
  );
  for (const id of lostAgain) skipped.add(id);

  // Ids come from the tables: a concurrent sync may have inserted first.
  const addedSources =
    fresh.length > 0 ||
    [...plans, ...retries].some((plan) => plan.newSources.length > 0);
  const [allActions, allSources] = await Promise.all([
    fresh.length > 0 ? GrowthActionRepository.listActions(projectId) : actions,
    addedSources ? GrowthActionRepository.listSources(projectId) : sources,
  ]);
  const actionByKey = new Map(allActions.map((a) => [a.dedupeKey, a]));
  const sourceIdsByAction = new Map<string, Map<string, string>>();
  for (const source of allSources) {
    const ids =
      sourceIdsByAction.get(source.actionId) ?? new Map<string, string>();
    sourceIdsByAction.set(
      source.actionId,
      ids.set(source.sourceKey, source.id),
    );
  }
  const targetsByAction = groupBy(targets, (target) => target.actionId);
  const evidenceByAction = groupBy(evidence, (row) => row.actionId);
  const createdIds = new Set(fresh.map((row) => row.action.id));

  const details: Parameters<typeof GrowthActionRepository.saveDetails>[0] = {
    targets: [],
    deleteTargetIds: [],
    evidence: [],
  };
  const results: UpsertResult[] = [];
  for (const { dedupeKey } of sorted) {
    const action = actionByKey.get(dedupeKey);
    if (!action || skipped.has(action.id)) {
      results.push({
        dedupeKey,
        actionId: action?.id ?? null,
        outcome: "skipped",
      });
      continue;
    }
    results.push({
      dedupeKey,
      actionId: action.id,
      outcome: createdIds.has(action.id) ? "created" : "existing",
    });
    const candidate = candidateByKey.get(dedupeKey);
    if (!candidate) continue;

    details.evidence.push(
      ...diffEvidence(
        action.id,
        evidenceByAction[action.id] ?? [],
        candidate,
        sourceIdsByAction.get(action.id) ?? new Map<string, string>(),
      ),
    );
    // Baselines point at the targets of a finished action.
    const status = statusById.get(action.id) ?? action.status;
    if (!isReported(candidate) || status === "done" || status === "measured")
      continue;
    const diff = diffTargets(
      action.id,
      targetsByAction[action.id] ?? [],
      candidate.targets,
      // A finding without targets leaves those a person added.
      opts.origin === "imported" &&
        action.origin === "imported" &&
        candidate.targets.length > 0,
    );
    details.targets.push(...diff.targets);
    details.deleteTargetIds.push(...diff.deleteTargetIds);
  }
  await GrowthActionRepository.saveDetails(details);

  const written = [
    ...plans.filter((plan) => !lostIds.includes(plan.action.id)),
    ...retries.filter((plan) => !lostAgain.includes(plan.action.id)),
  ];
  if (written.some((plan) => plan.status?.to === "done")) {
    await captureImpactQuietly(projectId);
  }
  return results;
}

/**
 * Null when no finding is open and none was dismissed by a person: a finding
 * that is already resolved, withdrawn or done raises nothing.
 */
function newAction(
  projectId: string,
  candidate: ActionCandidate,
  opts: UpsertOptions,
  now: string,
): NewAction | null {
  const open = candidate.sources.filter((source) => source.state === "open");
  const dismissed = candidate.sources.some(
    (source) => source.state === "closed" && source.closedAs === "dismissed",
  );
  if (open.length === 0 && !dismissed) return null;

  const { effort, factors, smallSample } = candidate;
  const { score, opportunity, confidence } = scoreAction({
    ...factors,
    smallSample,
    effort,
  });
  const byPerson = opts.origin === "user" || opts.origin === "agent";
  return {
    action: {
      id: crypto.randomUUID(),
      projectId,
      dedupeKey: candidate.dedupeKey,
      type: candidate.type,
      origin: opts.origin,
      status: open.length > 0 ? "proposed" : "dismissed",
      title: candidate.title,
      theme: candidate.theme,
      reason: candidate.reason,
      steps: candidate.steps,
      opportunity,
      effort,
      systemOpportunity: opportunity,
      score,
      factorDemand: factors.demand,
      factorGap: factors.gap,
      factorBusiness: factors.business,
      factorConfidence: confidence,
      smallSample,
      createdByUserId: byPerson ? opts.actor.userId : null,
      contentItemId: candidate.contentItemId ?? null,
      detectedAt:
        sortBy(open, (source) => source.seenAt).at(-1)?.seenAt ?? null,
      statusChangedAt: now,
      // The return rule compares against the level at dismissal.
      dismissedOpportunity: open.length > 0 ? null : opportunity,
      lastEventId: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    },
    sources: candidate.sources,
  };
}
