import {
  and,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { chunk, uniqueBy } from "remeda";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { DB_BATCH_SIZE, runBatch } from "@/db/runBatch";
import {
  contentItems,
  contentPlanItems,
  contentTopicKeywords,
  contentTopics,
  growthActions,
  growthActionSources,
  growthSettings,
} from "@/db/schema";
import type {
  ActionTopic,
  PlanItemRef,
  StoredPlanItem,
} from "@/server/features/content-plan/types";
import { AppError } from "@/server/lib/errors";
import { DEFAULT_PLAN_CAPACITY } from "@/types/schemas/contentPlan";

const plan = contentPlanItems;
const topics = contentTopics;
// Items per CASE date update: 3 params each plus 3 for the rest.
const CASE_ITEMS = 30;

/** A bound value in a SELECT list, which Postgres cannot type from a column. */
function textValue<T extends string | null>(value: T) {
  return sql<T>`cast(${value} as text)`.as("value");
}

function selectItems(projectId: string, where?: SQL) {
  return db
    .select({
      ...getTableColumns(plan),
      topic: topics.name,
      score: topics.score,
      recommendation: topics.recommendation,
      targetUrl: topics.targetUrl,
      actionId: topics.actionId,
      actionStatus: growthActions.status,
      contentItemId: growthActions.contentItemId,
      itemStatus: contentItems.status,
      publicationUrl: contentItems.publicationUrl,
      publishedAt: contentItems.publishedAt,
    })
    .from(plan)
    .innerJoin(topics, eq(topics.id, plan.topicId))
    .leftJoin(growthActions, eq(growthActions.id, topics.actionId))
    .leftJoin(contentItems, eq(contentItems.id, growthActions.contentItemId))
    .where(and(eq(plan.projectId, projectId), where));
}

function listItems(projectId: string): Promise<StoredPlanItem[]> {
  return selectItems(projectId);
}

async function getItem(
  projectId: string,
  ref: PlanItemRef,
): Promise<StoredPlanItem | null> {
  const [row] = await selectItems(
    projectId,
    "planItemId" in ref
      ? eq(plan.id, ref.planItemId)
      : eq(plan.topicId, ref.topicId),
  );
  return row ?? null;
}

async function getCapacity(projectId: string): Promise<number> {
  const [row] = await db
    .select({ capacity: growthSettings.monthlyCapacity })
    .from(growthSettings)
    .where(eq(growthSettings.projectId, projectId));
  return row?.capacity ?? DEFAULT_PLAN_CAPACITY;
}

async function setCapacity(projectId: string, perMonth: number): Promise<void> {
  await db
    .insert(growthSettings)
    .values({ projectId, monthlyCapacity: perMonth })
    .onConflictDoUpdate({
      target: growthSettings.projectId,
      set: { monthlyCapacity: perMonth },
    });
}

/** The named topics, or every topic that has an action or is a source of one. */
async function listActionTopics(
  projectId: string,
  topicIds?: string[],
): Promise<ActionTopic[]> {
  const rows = await db
    .select({
      ...getTableColumns(topics),
      mainKeyword: contentTopicKeywords.keyword,
    })
    .from(topics)
    .leftJoin(
      contentTopicKeywords,
      and(
        eq(contentTopicKeywords.topicId, topics.id),
        eq(contentTopicKeywords.isMain, true),
      ),
    )
    .where(
      and(
        eq(topics.projectId, projectId),
        topicIds
          ? inArray(topics.id, topicIds)
          : or(
              isNotNull(topics.actionId),
              inArray(
                topics.id,
                db
                  .select({ id: growthActionSources.topicId })
                  .from(growthActionSources)
                  .where(
                    and(
                      eq(growthActionSources.projectId, projectId),
                      isNotNull(growthActionSources.topicId),
                    ),
                  ),
              ),
            ),
      ),
    );
  return uniqueBy(rows, (row) => row.id);
}

/**
 * Accepts each topic with its action and adds its plan item; an existing item
 * stays. Returns the topics that are now accepted with that action: a topic
 * that was decided on or linked elsewhere meanwhile is left out.
 */
async function acceptTopics(
  projectId: string,
  rows: { topicId: string; actionId: string }[],
  today: string,
  now: string,
): Promise<string[]> {
  try {
    await runBatch((tx) => [
      // action_id is unique, and a merged topic gives up its link.
      tx
        .update(topics)
        .set({ actionId: null })
        .where(
          and(
            eq(topics.projectId, projectId),
            eq(topics.status, "merged"),
            inArray(
              topics.actionId,
              rows.map((row) => row.actionId),
            ),
          ),
        ),
      ...rows.flatMap(({ topicId, actionId }) => [
        tx
          .update(topics)
          .set({ status: "accepted", actionId, updatedAt: now })
          .where(
            and(
              eq(topics.id, topicId),
              eq(topics.projectId, projectId),
              inArray(topics.status, ["active", "accepted"]),
              or(isNull(topics.actionId), eq(topics.actionId, actionId)),
            ),
          ),
        // Keys must follow the table's column order. SQLite cannot parse
        // SELECT … ON CONFLICT without the WHERE.
        tx
          .insert(plan)
          .select(
            tx
              .select({
                id: textValue(crypto.randomUUID()),
                projectId: topics.projectId,
                topicId: topics.id,
                authorUserId: textValue(null),
                // The refill places it next.
                dueDate: textValue(today),
                placedBy: textValue("rule"),
                createdAt: textValue(now),
                updatedAt: textValue(now),
              })
              .from(topics)
              .where(
                and(
                  eq(topics.id, topicId),
                  eq(topics.projectId, projectId),
                  eq(topics.status, "accepted"),
                  eq(topics.actionId, actionId),
                ),
              ),
          )
          .onConflictDoNothing(),
      ]),
    ]);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw new AppError(
      "CONFLICT",
      "Another topic already has this action. Reload and try again.",
    );
  }
  const actionIds = new Map(rows.map((row) => [row.topicId, row.actionId]));
  const accepted = await db
    .select({ id: topics.id, actionId: topics.actionId })
    .from(topics)
    .where(
      and(
        eq(topics.projectId, projectId),
        eq(topics.status, "accepted"),
        inArray(topics.id, [...actionIds.keys()]),
      ),
    );
  return accepted
    .filter((topic) => topic.actionId === actionIds.get(topic.id))
    .map((topic) => topic.id);
}

/** Un-accepts the topic and deletes its plan item; the action link stays. */
async function removeItem(
  projectId: string,
  topicId: string,
  now: string,
): Promise<void> {
  await runBatch((tx) => [
    tx
      .update(topics)
      .set({ status: "active", updatedAt: now })
      .where(
        and(
          eq(topics.id, topicId),
          eq(topics.projectId, projectId),
          eq(topics.status, "accepted"),
        ),
      ),
    tx
      .delete(plan)
      .where(and(eq(plan.topicId, topicId), eq(plan.projectId, projectId))),
  ]);
}

/** False when the item does not exist any more. */
async function updateItem(
  projectId: string,
  itemId: string,
  patch: { dueDate?: string; placedBy?: "user"; authorUserId?: string | null },
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(plan)
    .set({ ...patch, updatedAt: now })
    .where(and(eq(plan.id, itemId), eq(plan.projectId, projectId)))
    .returning({ id: plan.id });
  return rows.length > 0;
}

/** Skips items a user has moved meanwhile. */
async function saveDueDates(
  projectId: string,
  changes: { id: string; dueDate: string }[],
  now: string,
): Promise<void> {
  for (const batch of chunk(chunk(changes, CASE_ITEMS), DB_BATCH_SIZE)) {
    await runBatch((tx) =>
      batch.map((part) =>
        tx
          .update(plan)
          .set({
            dueDate: sql`case ${plan.id} ${sql.join(
              part.map((c) => sql`when ${c.id} then ${c.dueDate}`),
              sql` `,
            )} end`,
            updatedAt: now,
          })
          .where(
            and(
              eq(plan.projectId, projectId),
              eq(plan.placedBy, "rule"),
              inArray(
                plan.id,
                part.map((c) => c.id),
              ),
            ),
          ),
      ),
    );
  }
}

export const ContentPlanRepository = {
  listItems,
  getItem,
  getCapacity,
  setCapacity,
  listActionTopics,
  acceptTopics,
  removeItem,
  updateItem,
  saveDueDates,
};
