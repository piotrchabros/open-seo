import { uniqueBy } from "remeda";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { listPromptLabels } from "@/server/features/ai-visibility/repositories/aiVisibilityMetricsRepository";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import {
  SYSTEM_ACTOR,
  type ActionActor,
  type CandidateTarget,
} from "@/server/features/growth-actions/types";
import { loadPageKeys } from "@/server/features/growth-analysis/services/pageKeys";
import { AppError } from "@/server/lib/errors";
import {
  actionKeyContentPrompt,
  actionKeyIndexing,
  actionKeyOptimize,
  actionKeyOutreach,
  actionKeyUser,
  actionUrlKey,
} from "@/shared/action-keys";
import type {
  GrowthActionCreate,
  GrowthActionPatch,
  GrowthActionType,
} from "@/types/schemas/growthActions";
import { diffTargets } from "./actionDetails";
import { assertAssignable } from "./assignees";
import { captureImpactQuietly } from "./impactCapture";
import { syncActions } from "./syncActions";

const DEFAULT_THEMES: Record<GrowthActionType, string> = {
  content: "Content",
  optimize: "Page improvements",
  outreach: "Outreach",
  technical: "Technical health",
  schema: "Structured data",
  indexing: "Indexing",
  facts: "Brand facts",
  other: "Other",
};

function pageUrlKey(url: string): string {
  const key = /^https?:\/\//i.test(url) ? actionUrlKey(url) : null;
  if (!key) {
    throw new AppError("VALIDATION_ERROR", `"${url}" is not a page URL.`);
  }
  return key;
}

async function buildTargets(
  projectId: string,
  inputs: NonNullable<GrowthActionCreate["targets"]>,
): Promise<{ targets: CandidateTarget[]; topic: string | null }> {
  const promptIds = inputs.flatMap((t) =>
    t.kind === "prompt" ? t.promptId : [],
  );
  const prompts = new Map(
    (await listPromptLabels(projectId, [...new Set(promptIds)])).map((p) => [
      p.id,
      p,
    ]),
  );
  const targets = inputs.map((input): CandidateTarget => {
    const none = { promptId: null, url: null, keyword: null };
    switch (input.kind) {
      case "prompt": {
        const prompt = prompts.get(input.promptId);
        if (!prompt) throw new AppError("NOT_FOUND", "Prompt not found.");
        return {
          ...none,
          kind: "prompt",
          targetKey: `prompt:${prompt.id}`,
          label: prompt.text,
          promptId: prompt.id,
        };
      }
      case "page":
        return {
          ...none,
          kind: "page",
          targetKey: pageUrlKey(input.url),
          label: input.url,
          url: input.url,
        };
      case "keyword":
        return {
          ...none,
          kind: "keyword",
          targetKey: `keyword:${input.keyword.toLowerCase()}`,
          label: input.keyword,
          keyword: input.keyword,
        };
    }
  });
  return {
    targets: uniqueBy(targets, (t) => t.targetKey),
    topic: prompts.values().next().value?.topic ?? null,
  };
}

/**
 * A key a sync also builds, when one page or prompt says what it is about. The
 * import keys optimize and indexing by where a page moved to, so they do here. Outreach keys stay as typed: they name foreign pages.
 */
async function chooseDedupeKey(
  projectId: string,
  type: GrowthActionType,
  targets: CandidateTarget[],
): Promise<string> {
  const only = (kind: CandidateTarget["kind"]) => {
    const ofKind = targets.filter((t) => t.kind === kind);
    return ofKind.length === 1 ? ofKind[0] : null;
  };
  const prompt = only("prompt");
  const page = only("page");
  if (type === "content" && prompt?.promptId) {
    return actionKeyContentPrompt(prompt.promptId);
  }
  if (page) {
    const { urlKeyOf } = await loadPageKeys(projectId);
    const pageKey = urlKeyOf(page.url ?? "") ?? page.targetKey;
    if (type === "optimize") return actionKeyOptimize(pageKey, "");
    if (type === "indexing") return actionKeyIndexing(pageKey, "");
    if (type === "outreach") return actionKeyOutreach(page.targetKey);
  }
  return actionKeyUser(crypto.randomUUID());
}

/** The rows of targets a person or an agent chose; a later finding keeps them. */
const chosenRows = (actionId: string, targets: CandidateTarget[]) =>
  diffTargets(actionId, [], targets, false).targets.map((row) => ({
    ...row,
    addedByUser: true,
  }));

export async function createAction(
  input: {
    projectId: string;
    organizationId: string;
    actor: ActionActor;
    /** A caller-owned key: a second create with it returns the first action. */
    dedupeKey?: string;
    evidence?: {
      kind: "metric" | "link";
      label: string;
      valueText: string | null;
      href: string | null;
    }[];
  } & GrowthActionCreate,
): Promise<{ actionId: string; alreadyExists: boolean }> {
  const { projectId, actor } = input;
  // Findings first, so an existing finding already owns its key.
  await syncActions(projectId, SYSTEM_ACTOR);
  if (input.assigneeUserId) {
    await assertAssignable(input.organizationId, input.assigneeUserId);
  }
  const { targets, topic } = await buildTargets(projectId, input.targets ?? []);
  const dedupeKey =
    input.dedupeKey ?? (await chooseDedupeKey(projectId, input.type, targets));

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await GrowthActionRepository.insertActions(
    [
      {
        action: {
          id,
          projectId,
          dedupeKey,
          type: input.type,
          origin: actor.kind === "user" ? "user" : "agent",
          status: "open",
          title: input.title,
          theme: input.theme ?? topic ?? DEFAULT_THEMES[input.type],
          reason: input.reason ?? "",
          steps: input.steps ?? "",
          opportunity: input.opportunity,
          effort: input.effort,
          assigneeUserId: input.assigneeUserId ?? null,
          createdByUserId: actor.userId,
          dueDate: input.dueDate ?? null,
          statusChangedAt: now,
          lastEventId: crypto.randomUUID(),
          createdAt: now,
          updatedAt: now,
        },
        sources: [],
      },
    ],
    { actor, reason: "created" },
  );

  const stored = (await GrowthActionRepository.listActions(projectId)).find(
    (action) => action.dedupeKey === dedupeKey,
  );
  if (!stored) throw new AppError("INTERNAL_ERROR", "Action not saved.");
  if (stored.id !== id) return { actionId: stored.id, alreadyExists: true };
  await GrowthActionRepository.saveDetails({
    targets: chosenRows(id, targets),
    deleteTargetIds: [],
    evidence: (input.evidence ?? []).map((e, position) => ({
      id: crypto.randomUUID(),
      actionId: id,
      evidenceKey: `created:${position}`,
      position,
      kind: e.kind,
      label: e.label,
      valueText: e.valueText,
      href: e.href,
      provenance: "measured" as const,
      observedAt: now,
    })),
  });
  return { actionId: id, alreadyExists: false };
}

/** Checks targets for an action that has none, before anything is written. */
async function planNewTargets(
  projectId: string,
  ids: string[],
  inputs: NonNullable<GrowthActionPatch["targets"]>,
) {
  if (ids.length !== 1) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Targets can be added to one action at a time.",
    );
  }
  const [id] = ids;
  // Findings first, so an existing finding already owns its key.
  await syncActions(projectId, SYSTEM_ACTOR);
  const [[action], stored] = await Promise.all([
    GrowthActionRepository.listActions(projectId, id),
    GrowthActionRepository.listTargets(projectId, id),
  ]);
  if (!action) throw new AppError("NOT_FOUND", "Action not found.");
  if (stored.length > 0) {
    throw new AppError("CONFLICT", "This action already has targets.");
  }
  const { targets } = await buildTargets(projectId, inputs);
  return {
    action,
    rows: chosenRows(id, targets),
    // Any other key belongs to a finding, a topic or an analysis.
    dedupeKey: action.dedupeKey.startsWith(actionKeyUser(""))
      ? await chooseDedupeKey(projectId, action.type, targets)
      : undefined,
  };
}

/**
 * Last write wins; text and rating edits freeze those fields against import. A
 * patch with a draft applies to outreach actions only, and one with targets to
 * a single action that has none.
 */
export async function updateAction(input: {
  projectId: string;
  organizationId: string;
  actionIds: string[];
  patch: GrowthActionPatch;
}): Promise<{
  changed: number;
  skipped: { actionId: string; reason: string }[];
}> {
  const { projectId } = input;
  const { targets: targetInputs, ...patch } = input.patch;
  if (patch.assigneeUserId) {
    await assertAssignable(input.organizationId, patch.assigneeUserId);
  }
  const ids = [...new Set(input.actionIds)];
  const added = targetInputs
    ? await planNewTargets(projectId, ids, targetInputs)
    : null;
  const now = new Date().toISOString();
  const textEdited = [patch.title, patch.theme, patch.reason, patch.steps].some(
    (value) => value !== undefined,
  );
  const ratingEdited =
    patch.opportunity !== undefined || patch.effort !== undefined;
  const draftEdited = patch.draftMarkdown !== undefined;
  const updated = new Set(
    await GrowthActionRepository.updateFields(
      projectId,
      ids,
      {
        ...patch,
        ...(textEdited && { textEditedAt: now }),
        ...(ratingEdited && { ratingEditedAt: now }),
        ...(draftEdited && { draftUpdatedAt: now }),
        ...(added?.dedupeKey && { dedupeKey: added.dedupeKey }),
        updatedAt: now,
      },
      draftEdited ? "outreach" : undefined,
    ).catch((error: unknown) => {
      // The key is the only unique column an edit sets.
      if (!isUniqueViolation(error)) throw error;
      throw new AppError(
        "CONFLICT",
        "Another action already covers this target.",
      );
    }),
  );
  if (added && updated.has(added.action.id)) {
    await GrowthActionRepository.saveDetails({
      targets: added.rows,
      deleteTargetIds: [],
      evidence: [],
    });
    if (added.action.status === "done") await captureImpactQuietly(projectId);
  }
  const missed = ids.filter((id) => !updated.has(id));
  // Only a draft leaves out actions that exist.
  const existing = new Set(
    draftEdited && missed.length > 0
      ? (await GrowthActionRepository.listActions(projectId)).map((a) => a.id)
      : [],
  );
  return {
    changed: updated.size,
    skipped: missed.map((actionId) => ({
      actionId,
      reason: existing.has(actionId)
        ? "Only an outreach action has a draft."
        : "Action not found.",
    })),
  };
}
