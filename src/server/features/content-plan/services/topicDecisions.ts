import { unique } from "remeda";
import { ContentTopicRepository as repo } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import type { Market } from "@/server/features/content-plan/types";
import { AppError } from "@/server/lib/errors";
import type {
  ContentTopicAction,
  ContentTopicStatus,
} from "@/types/schemas/contentPlan";

const NOT_MERGED: ContentTopicStatus[] = ["active", "accepted", "rejected"];
const OPEN: ContentTopicStatus[] = ["active", "accepted"];

const conflict = () =>
  new AppError("CONFLICT", "The topic changed. Reload and try again.");

/** The statuses a one-row decision may start from, and what it writes. */
function rowChange(
  action: Extract<
    ContentTopicAction,
    { type: "pin" | "unpin" | "reject" | "restore" | "rename" }
  >,
) {
  switch (action.type) {
    case "pin":
      return { from: NOT_MERGED, patch: { pinned: true } };
    case "unpin":
      return { from: NOT_MERGED, patch: { pinned: false } };
    case "reject":
      return {
        from: ["active" as const],
        patch: { status: "rejected" as const },
      };
    case "restore":
      return {
        from: ["rejected" as const],
        patch: { status: "active" as const },
      };
    case "rename":
      return {
        from: NOT_MERGED,
        patch: { name: action.name, editedByUser: true },
      };
  }
}

/**
 * Applies one user decision. Returns the topics it changed and those whose
 * keywords changed, which the caller scores again.
 */
export async function applyTopicAction(
  projectId: string,
  market: Market,
  action: ContentTopicAction,
): Promise<{ changed: string[]; rescore: string[] }> {
  const now = new Date().toISOString();
  const topics = await repo.listTopics(projectId);
  const topicOf = (id: string) => {
    const topic = topics.find((t) => t.id === id);
    if (!topic) throw new AppError("NOT_FOUND", "Topic not found.");
    return topic;
  };

  if (action.type === "merge") {
    if (action.topicId === action.intoTopicId)
      throw new AppError(
        "VALIDATION_ERROR",
        "A topic cannot be merged into itself.",
      );
    const source = topicOf(action.topicId);
    const target = topicOf(action.intoTopicId);
    if (!OPEN.includes(source.status) || !OPEN.includes(target.status))
      throw conflict();
    if (source.status === "accepted" && target.status !== "accepted")
      throw new AppError(
        "CONFLICT",
        "An accepted topic can only be merged into another accepted topic. Merge the other way round, or un-accept it first.",
      );
    const { keepActionId } = action;
    if (keepActionId) {
      if (keepActionId !== source.actionId && keepActionId !== target.actionId)
        throw new AppError(
          "VALIDATION_ERROR",
          "keepActionId must be the action of one of the two topics.",
        );
    } else if (source.actionId && target.actionId) {
      throw new AppError(
        "CONFLICT",
        "Both topics have an action. Name the one to keep in keepActionId.",
      );
    }
    const merged = await repo.mergeTopics(projectId, {
      source,
      target,
      // The kept action moves to the target, which is the topic that stays.
      swapActions:
        keepActionId !== undefined && keepActionId === source.actionId,
      now,
    });
    if (!merged) throw conflict();
    return { changed: [source.id, target.id], rescore: [target.id] };
  }

  if (action.type === "split" || action.type === "moveKeywords") {
    const keywordIds = unique(action.keywordIds);
    const keywords = (await repo.listKeywords(projectId, market)).filter((k) =>
      keywordIds.includes(k.id),
    );
    if (keywords.length !== keywordIds.length)
      throw new AppError("NOT_FOUND", "Keyword not found.");
    const newTopic =
      action.type === "split"
        ? { id: crypto.randomUUID(), name: action.name }
        : undefined;
    const topicId = action.type === "split" ? newTopic?.id : action.topicId;
    if (topicId && !newTopic && !OPEN.includes(topicOf(topicId).status))
      throw conflict();
    const placed = await repo.placeKeywords(projectId, {
      keywordIds,
      topicId: topicId ?? null,
      newTopic,
      now,
    });
    if (!placed) throw conflict();
    const touched = unique([
      ...keywords.flatMap((k) => k.topicId ?? []),
      ...(topicId ? [topicId] : []),
    ]);
    return { changed: touched, rescore: touched };
  }

  const { from, patch } = rowChange(action);
  topicOf(action.topicId);
  const updated = await repo.updateTopicRow(projectId, action.topicId, from, {
    ...patch,
    updatedAt: now,
  });
  if (!updated) throw conflict();
  return { changed: [action.topicId], rescore: [] };
}
