import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch, DB_BATCH_SIZE } from "@/db/runBatch";
import { aiPromptClassifications, aiPrompts, aiTrackers } from "@/db/schema";
import {
  writeConfiguration,
  type ConfigurationRows,
  type PromptRow,
} from "@/server/features/ai-visibility/repositories/aiVisibilityConfigurationRepository";
import type { FunnelStage } from "@/shared/prompt-intelligence";

export type ClassificationRow = typeof aiPromptClassifications.$inferSelect;
type AiClassificationInput = Omit<
  typeof aiPromptClassifications.$inferInsert,
  "prioritySource" | "funnelSource"
>;

const c = aiPromptClassifications;

/** Every prompt of the project's tracker with its rating, if any. */
async function listForProject(
  projectId: string,
): Promise<Array<PromptRow & { classification: ClassificationRow | null }>> {
  const rows = await db
    .select({ prompt: aiPrompts, classification: c })
    .from(aiPrompts)
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .leftJoin(c, eq(c.promptId, aiPrompts.id))
    .where(eq(aiTrackers.projectId, projectId))
    .orderBy(aiPrompts.createdAt, aiPrompts.id);
  return rows.map((row) => ({
    ...row.prompt,
    classification: row.classification,
  }));
}

/** Unarchived prompts with no rating or a rating older than the prompt. */
async function listClassificationTargets(
  projectId: string,
  promptIds?: string[],
): Promise<{ id: string; text: string; topic: string }[]> {
  if (promptIds?.length === 0) return [];
  return db
    .select({ id: aiPrompts.id, text: aiPrompts.text, topic: aiPrompts.topic })
    .from(aiPrompts)
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .leftJoin(c, eq(c.promptId, aiPrompts.id))
    .where(
      and(
        eq(aiTrackers.projectId, projectId),
        eq(aiPrompts.archived, false),
        or(isNull(c.promptId), lt(c.classifiedAt, aiPrompts.createdAt)),
        promptIds ? inArray(aiPrompts.id, promptIds) : undefined,
      ),
    )
    .orderBy(aiPrompts.createdAt, aiPrompts.id);
}

/** Stores AI ratings; a value the person set is kept, the rest is replaced. */
async function upsertAiClassifications(
  rows: AiClassificationInput[],
): Promise<void> {
  if (rows.length === 0) return;
  await runBatch((tx) =>
    rows.map((row) =>
      tx
        .insert(c)
        .values({ ...row, prioritySource: "ai", funnelSource: "ai" })
        .onConflictDoUpdate({
          target: c.promptId,
          set: {
            health: sql`excluded.health`,
            healthFactor: sql`excluded.health_factor`,
            fit: sql`excluded.fit`,
            model: sql`excluded.model`,
            classifiedAt: sql`excluded.classified_at`,
            priority: sql`case when ${c.prioritySource} = 'user' then ${c.priority} else excluded.priority end`,
            funnelStage: sql`case when ${c.funnelSource} = 'user' then ${c.funnelStage} else excluded.funnel_stage end`,
          },
        }),
    ),
  );
}

/** Sets a priority and/or funnel stage as the person's own; null if not found. */
async function setUserOverride(
  projectId: string,
  promptId: string,
  patch: { priority?: number; funnelStage?: FunnelStage },
): Promise<ClassificationRow | null> {
  const inProject = db
    .select({ id: aiPrompts.id })
    .from(aiPrompts)
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .where(eq(aiTrackers.projectId, projectId));
  const [row] = await db
    .update(c)
    .set({
      ...(patch.priority === undefined
        ? {}
        : { priority: patch.priority, prioritySource: "user" as const }),
      ...(patch.funnelStage === undefined
        ? {}
        : { funnelStage: patch.funnelStage, funnelSource: "user" as const }),
    })
    .where(and(eq(c.promptId, promptId), inArray(c.promptId, inProject)))
    .returning();
  return row ?? null;
}

/**
 * Saves the tracker configuration and carries the person's own priority and
 * funnel stage from each edited prompt (fromId, now archived) to its
 * replacement (toId), which stays stale so it is rated again.
 */
async function saveConfigurationWithOverrides(
  rows: ConfigurationRows,
  edits: { fromId: string; toId: string }[],
): Promise<void> {
  const sources = new Map<string, ClassificationRow>();
  for (const ids of chunk(
    edits.map((edit) => edit.fromId),
    DB_BATCH_SIZE,
  )) {
    const found = await db
      .select()
      .from(c)
      .where(
        and(
          inArray(c.promptId, ids),
          or(eq(c.prioritySource, "user"), eq(c.funnelSource, "user")),
        ),
      );
    for (const row of found) sources.set(row.promptId, row);
  }

  await runBatch((tx) => [
    ...writeConfiguration(tx, rows),
    ...edits.flatMap(({ fromId, toId }) => {
      const source = sources.get(fromId);
      if (!source) return [];
      return [
        tx
          .insert(c)
          .values({ ...source, promptId: toId })
          .onConflictDoUpdate({
            target: c.promptId,
            set: {
              ...(source.prioritySource === "user"
                ? { priority: source.priority, prioritySource: "user" as const }
                : {}),
              ...(source.funnelSource === "user"
                ? {
                    funnelStage: source.funnelStage,
                    funnelSource: "user" as const,
                  }
                : {}),
            },
          }),
      ];
    }),
  ]);
}

/** Deletes archived prompts of a tracker (their ratings cascade); returns how many. */
async function deleteArchivedPrompts(
  trackerId: string,
  promptIds: string[],
): Promise<number> {
  let deleted = 0;
  for (const ids of chunk(promptIds, DB_BATCH_SIZE)) {
    const removed = await db
      .delete(aiPrompts)
      .where(
        and(
          eq(aiPrompts.trackerId, trackerId),
          eq(aiPrompts.archived, true),
          inArray(aiPrompts.id, ids),
        ),
      )
      .returning({ id: aiPrompts.id });
    deleted += removed.length;
  }
  return deleted;
}

export const PromptClassificationRepository = {
  listForProject,
  listClassificationTargets,
  upsertAiClassifications,
  setUserOverride,
  saveConfigurationWithOverrides,
  deleteArchivedPrompts,
} as const;
