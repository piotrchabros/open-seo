import { sortBy, unique } from "remeda";
import type { z } from "zod";
import { ContentPlanRepository as repo } from "@/server/features/content-plan/repositories/ContentPlanRepository";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import { getPlanOverview } from "@/server/features/content-plan/services/planOverview";
import { refillCalendar } from "@/server/features/content-plan/services/planRefill";
import { toPlanItem } from "@/server/features/content-plan/services/planView";
import type {
  ActionTopic,
  PlanItemRef,
  StoredTopic,
} from "@/server/features/content-plan/types";
import { GrowthActionRepository } from "@/server/features/growth-actions/repositories/GrowthActionRepository";
import { assertAssignable } from "@/server/features/growth-actions/services/assignees";
import { changeStatus } from "@/server/features/growth-actions/services/changeStatus";
import { upsertCandidates } from "@/server/features/growth-actions/services/syncActions";
import {
  topicActionKey,
  topicCandidate,
} from "@/server/features/growth-actions/services/topicFindings";
import type {
  ActionActor,
  StoredAction,
} from "@/server/features/growth-actions/types";
import { AppError } from "@/server/lib/errors";
import type {
  ContentPlan,
  ContentPlanItem,
  contentPlanListSchema,
} from "@/types/schemas/contentPlan";

const conflict = () =>
  new AppError("CONFLICT", "The topic changed. Reload and try again.");

async function getPlan(
  input: { projectId: string } & z.infer<typeof contentPlanListSchema>,
): Promise<ContentPlan> {
  const { projectId, from, to } = input;
  const q = input.q?.toLowerCase();
  const [capacity, rows] = await Promise.all([
    repo.getCapacity(projectId),
    repo.listItems(projectId),
  ]);
  const items = rows
    .map(toPlanItem)
    .filter(
      (item) =>
        (!from || item.dueDate >= from) &&
        (!to || item.dueDate <= to) &&
        (!q || item.topic.toLowerCase().includes(q)),
    );
  return {
    capacity,
    items: sortBy(
      items,
      (item) => item.dueDate,
      [(item) => item.score, "desc"],
      (item) => item.topic,
    ),
  };
}

/**
 * The action of the topics merged into this one, through chains, when there is
 * exactly one: it is linked rather than duplicated.
 */
function mergedAction(
  topicId: string,
  allTopics: StoredTopic[],
  actions: StoredAction[],
) {
  const ids = new Set([topicId]);
  for (let size = 0; size !== ids.size; ) {
    size = ids.size;
    for (const t of allTopics)
      if (
        t.status === "merged" &&
        t.mergedIntoTopicId &&
        ids.has(t.mergedIntoTopicId)
      )
        ids.add(t.id);
  }
  const found = actions.filter((a) =>
    allTopics.some(
      (t) => t.id !== topicId && ids.has(t.id) && t.actionId === a.id,
    ),
  );
  return found.length === 1 ? found[0] : undefined;
}

/**
 * The kind and key of each topic's action, and the stored action if there is
 * one. Throws when an action would belong to two topics.
 */
function resolveActions(
  topics: ActionTopic[],
  allTopics: StoredTopic[],
  actions: StoredAction[],
) {
  const topicByKey = new Map<string, ActionTopic>();
  return topics.map((topic) => {
    const own = topicActionKey(topic);
    const action =
      actions.find((a) => a.id === topic.actionId) ??
      actions.find((a) => a.dedupeKey === own.dedupeKey) ??
      mergedAction(topic.id, allTopics, actions);
    const dedupeKey = action?.dedupeKey ?? own.dedupeKey;

    const twin = topicByKey.get(dedupeKey);
    if (twin)
      throw new AppError(
        "CONFLICT",
        `"${twin.name}" and "${topic.name}" lead to the same action. Merge the two topics, or accept only one.`,
      );
    topicByKey.set(dedupeKey, topic);

    // A merged topic gives up its link on accept.
    const holder =
      action &&
      allTopics.find(
        (t) =>
          t.actionId === action.id &&
          t.id !== topic.id &&
          t.status !== "merged",
      );
    if (holder)
      throw new AppError(
        "CONFLICT",
        holder.status === "rejected"
          ? `The action for "${topic.name}" belongs to the rejected topic "${holder.name}". Restore that topic first, then merge the two.`
          : `The action for "${topic.name}" belongs to the topic "${holder.name}". Merge the two topics.`,
      );
    const type: "content" | "optimize" = action
      ? action.type === "optimize"
        ? "optimize"
        : "content"
      : own.type;
    return { topic, type, dedupeKey, action };
  });
}

/**
 * Adds the topics to the plan, each with exactly one action. The action comes
 * first: after a crash the topic is still active, and accepting it again links
 * the same action.
 */
async function accept(input: {
  projectId: string;
  topicIds: string[];
  actor: ActionActor;
}): Promise<{ accepted: number; linked: number }> {
  const { projectId, actor } = input;
  const now = new Date().toISOString();
  const topicIds = unique(input.topicIds);
  const [topics, allTopics, actions] = await Promise.all([
    repo.listActionTopics(projectId, topicIds),
    ContentTopicRepository.listTopics(projectId),
    GrowthActionRepository.listActions(projectId),
  ]);
  if (topics.length !== topicIds.length)
    throw new AppError("NOT_FOUND", "Topic not found.");
  if (topics.some((t) => t.status !== "active" && t.status !== "accepted"))
    throw conflict();
  const resolved = resolveActions(topics, allTopics, actions);

  // A live action is only linked: a candidate with the topic alone would
  // replace the text and targets its other findings gave it. The next sync
  // adds the topic to them.
  const candidates = resolved.flatMap(({ topic, type, dedupeKey, action }) =>
    !action || action.status === "no_longer_applies"
      ? [
          topicCandidate({
            projectId,
            topic,
            type,
            dedupeKey,
            state: "open",
            seenAt: now,
          }),
        ]
      : [],
  );
  if (candidates.length > 0) {
    const results = await upsertCandidates(projectId, candidates, {
      origin: "imported",
      actor,
      now,
    });
    if (results.some((r) => !r.actionId || r.outcome === "skipped"))
      throw conflict();
  }

  const actionByKey = new Map(
    (await GrowthActionRepository.listActions(projectId)).map((a) => [
      a.dedupeKey,
      a,
    ]),
  );
  const links = resolved.map(({ topic, dedupeKey }) => {
    const action = actionByKey.get(dedupeKey);
    if (!action) throw conflict();
    return { topicId: topic.id, action };
  });
  // Any other status is the user's own and stays.
  const proposed = links.filter((link) => link.action.status === "proposed");
  if (proposed.length > 0)
    await changeStatus({
      projectId,
      actionIds: proposed.map((link) => link.action.id),
      to: "open",
      actor,
    });

  const accepted = await repo.acceptTopics(
    projectId,
    links.map(({ topicId, action }) => ({ topicId, actionId: action.id })),
    now.slice(0, 10),
    now,
  );
  // Also after a partial accept, whose items need their dates.
  await refillCalendar(projectId);
  if (accepted.length !== topicIds.length) throw conflict();
  return {
    accepted: accepted.length,
    linked: resolved.filter((row) => row.action).length,
  };
}

async function requireItem(projectId: string, ref: PlanItemRef) {
  const item = await repo.getItem(projectId, ref);
  if (!item) throw new AppError("NOT_FOUND", "Plan item not found.");
  return item;
}

/** The action and a started article stay, and the topic keeps its link. */
async function unaccept(input: {
  projectId: string;
  ref: PlanItemRef;
}): Promise<{ topicId: string; actionId: string | null }> {
  const { projectId } = input;
  const { topicId, actionId } = await requireItem(projectId, input.ref);
  await repo.removeItem(projectId, topicId, new Date().toISOString());
  await refillCalendar(projectId);
  return { topicId, actionId };
}

/** A date set here stays when the calendar is refilled. */
async function updateItem(input: {
  projectId: string;
  organizationId: string;
  ref: PlanItemRef;
  dueDate?: string;
  authorUserId?: string | null;
}): Promise<ContentPlanItem> {
  const { projectId, dueDate, authorUserId } = input;
  const { id } = await requireItem(projectId, input.ref);
  if (authorUserId) await assertAssignable(input.organizationId, authorUserId);
  await repo.updateItem(
    projectId,
    id,
    { authorUserId, ...(dueDate ? { dueDate, placedBy: "user" } : {}) },
    new Date().toISOString(),
  );
  return toPlanItem(await requireItem(projectId, { planItemId: id }));
}

async function setCapacity(input: {
  projectId: string;
  perMonth: number;
}): Promise<ContentPlan> {
  const { projectId, perMonth } = input;
  await repo.setCapacity(projectId, perMonth);
  await refillCalendar(projectId);
  return getPlan({ projectId });
}

export const ContentPlanService = {
  getPlan,
  accept,
  unaccept,
  updateItem,
  setCapacity,
  getOverview: getPlanOverview,
};
