import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { runBatch } from "@/db/runBatch";
import {
  contentKeywordSources,
  contentPlanItems,
  contentTopicKeywords,
  contentTopics,
  growthSettings,
} from "@/db/schema";
import type { StoredTopic } from "@/server/features/content-plan/types";
import { AppError } from "@/server/lib/errors";
import type { ContentTopicStatus } from "@/types/schemas/contentPlan";

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

const kw = contentTopicKeywords;
const topics = contentTopics;
// Literals, not parameters: a keyword update with 90 ids must stay within
// D1's 100 parameters.
const isOpen = sql`${topics.status} in ('active', 'accepted')`;

export async function setCannibalizationDays(
  projectId: string,
  days: number,
): Promise<void> {
  await db
    .insert(growthSettings)
    .values({ projectId, cannibalizationDays: days })
    .onConflictDoUpdate({
      target: growthSettings.projectId,
      set: { cannibalizationDays: days },
    });
}

/** False when the topic is not in one of the `from` statuses any more. */
export async function updateTopicRow(
  projectId: string,
  topicId: string,
  from: ContentTopicStatus[],
  patch: Partial<
    Pick<StoredTopic, "status" | "pinned" | "name" | "editedByUser">
  > & { updatedAt: string },
): Promise<boolean> {
  const rows = await db
    .update(topics)
    .set(patch)
    .where(
      and(
        eq(topics.id, topicId),
        eq(topics.projectId, projectId),
        inArray(topics.status, from),
      ),
    )
    .returning({ id: topics.id });
  return rows.length > 0;
}

/**
 * Moves keywords to a topic, to a new topic, or sets them aside (`topicId`
 * null). False when the existing target topic is not active or accepted any
 * more; then nothing moved.
 */
export async function placeKeywords(
  projectId: string,
  input: {
    keywordIds: string[];
    topicId: string | null;
    newTopic?: { id: string; name: string };
    now: string;
  },
): Promise<boolean> {
  const { keywordIds, topicId, newTopic, now } = input;
  const place = (tx: Tx) =>
    tx
      .update(kw)
      .set({
        topicId,
        placement: "user",
        // The rescore marks the main keyword of the topic they join.
        isMain: false,
        setAsideReason: topicId ? null : "user",
        updatedAt: now,
      })
      .where(
        and(
          eq(kw.projectId, projectId),
          inArray(kw.id, keywordIds),
          topicId && !newTopic
            ? exists(
                tx
                  .select({ id: topics.id })
                  .from(topics)
                  .where(
                    and(
                      eq(topics.id, topicId),
                      eq(topics.projectId, projectId),
                      isOpen,
                    ),
                  ),
              )
            : undefined,
        ),
      );
  if (!newTopic) {
    const rows = await place(db).returning({ id: kw.id });
    return rows.length > 0;
  }
  await runBatch((tx) => [
    tx.insert(topics).values({
      id: newTopic.id,
      projectId,
      name: newTopic.name,
      origin: "user",
      editedByUser: true,
      // Placeholders until the rescore.
      recommendation: "new_page",
      reasonKey: "not_scored",
      score: 0,
      createdAt: now,
      updatedAt: now,
    }),
    place(tx),
  ]);
  return true;
}

/**
 * Records the fan_out source and places the keyword, in one batch. `added` is
 * false when another request was first.
 */
export async function addFanOutKeyword(
  projectId: string,
  input: {
    keyword: string;
    stored: { id: string; topicId: string | null } | null;
    /** The target; equals `stored.topicId` when the keyword is already placed. */
    topicId: string;
    newTopic: { id: string; name: string } | null;
    now: string;
  },
): Promise<{ topicId: string; added: boolean }> {
  const { keyword, stored, topicId, newTopic, now } = input;
  const keywordId = stored?.id ?? crypto.randomUUID();
  const writeKeyword = (tx: Tx) => {
    // No conflict clause: the unique index stops the batch of a second request.
    if (!stored)
      return tx.insert(kw).values({
        id: keywordId,
        projectId,
        keyword,
        topicId,
        placement: "user",
        createdAt: now,
        updatedAt: now,
      });
    const row = and(eq(kw.id, stored.id), eq(kw.projectId, projectId));
    if (stored.topicId)
      return tx
        .update(kw)
        .set({ placement: "user", updatedAt: now })
        .where(row);
    return tx
      .update(kw)
      .set({
        topicId,
        placement: "user",
        isMain: false,
        setAsideReason: null,
        updatedAt: now,
      })
      .where(and(row, isNull(kw.topicId)));
  };
  let first = true;
  try {
    await runBatch((tx) => [
      ...(newTopic
        ? [
            tx.insert(topics).values({
              id: newTopic.id,
              projectId,
              name: newTopic.name,
              origin: "fan_out",
              // Placeholders until the rescore.
              recommendation: "new_page",
              reasonKey: "not_scored",
              score: 0,
              createdAt: now,
              updatedAt: now,
            }),
          ]
        : []),
      writeKeyword(tx),
      tx
        .insert(contentKeywordSources)
        .values({
          keywordId,
          source: "fan_out",
          detail: "",
          position: null,
          collectedAt: now,
        })
        .onConflictDoNothing(),
    ]);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    first = false;
  }
  const [row] = await db
    .select({ topicId: kw.topicId })
    .from(kw)
    .where(and(eq(kw.projectId, projectId), eq(kw.keyword, keyword)));
  if (!row?.topicId)
    throw new AppError("CONFLICT", "The keyword changed. Try again.");
  return { topicId: row.topicId, added: first && row.topicId === topicId };
}

/**
 * Merges `source` into `target` in one batch. The first statement applies
 * only while both topics are as they were read; every later one applies only
 * when the first did. False when it did not, and then nothing changed.
 */
export async function mergeTopics(
  projectId: string,
  input: {
    source: StoredTopic;
    target: StoredTopic;
    swapActions: boolean;
    now: string;
  },
): Promise<boolean> {
  const { source, target, swapActions, now } = input;
  const row = (id: string) =>
    and(eq(topics.id, id), eq(topics.projectId, projectId));
  const asRead = (topic: StoredTopic) =>
    and(
      row(topic.id),
      eq(topics.status, topic.status),
      topic.actionId === null
        ? isNull(topics.actionId)
        : eq(topics.actionId, topic.actionId),
    );
  const merged = and(
    row(source.id),
    eq(topics.status, "merged"),
    eq(topics.mergedIntoTopicId, target.id),
    eq(topics.updatedAt, now),
  );
  const found = (tx: Tx, where: ReturnType<typeof and>) =>
    exists(tx.select({ id: topics.id }).from(topics).where(where));

  await runBatch((tx) => [
    tx
      .update(topics)
      .set({ status: "merged", mergedIntoTopicId: target.id, updatedAt: now })
      .where(and(asRead(source), found(tx, asRead(target)))),
    // action_id is unique, so both are cleared before they are crossed.
    ...(swapActions
      ? [
          tx
            .update(topics)
            .set({ actionId: null })
            .where(
              and(
                eq(topics.projectId, projectId),
                inArray(topics.id, [source.id, target.id]),
                found(tx, merged),
              ),
            ),
          tx
            .update(topics)
            .set({ actionId: target.actionId })
            .where(and(row(source.id), found(tx, merged))),
          tx
            .update(topics)
            .set({ actionId: source.actionId })
            .where(and(row(target.id), found(tx, merged))),
        ]
      : []),
    tx
      .delete(contentPlanItems)
      .where(
        and(
          eq(contentPlanItems.projectId, projectId),
          eq(contentPlanItems.topicId, source.id),
          found(tx, merged),
        ),
      ),
    tx
      .update(topics)
      .set({ editedByUser: true, updatedAt: now })
      .where(and(row(target.id), found(tx, merged))),
    tx
      .update(kw)
      .set({ topicId: target.id, isMain: false, updatedAt: now })
      .where(
        and(
          eq(kw.projectId, projectId),
          eq(kw.topicId, source.id),
          found(tx, merged),
        ),
      ),
  ]);
  const applied = await db.select({ id: topics.id }).from(topics).where(merged);
  return applied.length > 0;
}
