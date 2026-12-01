import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  aiPromptClassifications,
  aiPromptOverrides,
  aiPrompts,
  aiTrackers,
} from "@/db/schema";
import {
  writeConfiguration,
  type ConfigurationRows,
  type PromptRow,
} from "@/server/features/ai-visibility/repositories/aiVisibilityConfigurationRepository";
import type { FunnelStage } from "@/shared/prompt-intelligence";

export type ClassificationRow = typeof aiPromptClassifications.$inferSelect;
export type OverrideRow = typeof aiPromptOverrides.$inferSelect;
type AiClassificationInput = Omit<
  typeof aiPromptClassifications.$inferInsert,
  "prioritySource" | "funnelSource"
>;

// D1 binds at most 100 parameters per statement; leave room for the others.
const IDS_PER_STATEMENT = 90;

const c = aiPromptClassifications;
const o = aiPromptOverrides;

/** Every prompt of the project's tracker with its AI rating and the person's override, if any. */
async function listForProject(projectId: string): Promise<
  Array<
    PromptRow & {
      classification: ClassificationRow | null;
      override: OverrideRow | null;
    }
  >
> {
  const rows = await db
    .select({ prompt: aiPrompts, classification: c, override: o })
    .from(aiPrompts)
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .leftJoin(c, eq(c.promptId, aiPrompts.id))
    .leftJoin(o, eq(o.promptId, aiPrompts.id))
    .where(eq(aiTrackers.projectId, projectId))
    .orderBy(aiPrompts.createdAt, aiPrompts.id);
  return rows.map((row) => ({
    ...row.prompt,
    classification: row.classification,
    override: row.override,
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

/** Stores AI ratings, replacing earlier ones; overrides live in their own table. */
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
            priority: sql`excluded.priority`,
            funnelStage: sql`excluded.funnel_stage`,
            prioritySource: "ai",
            funnelSource: "ai",
          },
        }),
    ),
  );
}

/**
 * Sets a priority and/or funnel stage as the person's own, rated or not.
 * Returns the override and the AI rating, or null if the prompt is not found.
 */
async function setUserOverride(
  projectId: string,
  promptId: string,
  patch: { priority?: number; funnelStage?: FunnelStage },
): Promise<{
  override: OverrideRow;
  classification: ClassificationRow | null;
} | null> {
  const [prompt] = await db
    .select({ id: aiPrompts.id })
    .from(aiPrompts)
    .innerJoin(aiTrackers, eq(aiTrackers.id, aiPrompts.trackerId))
    .where(
      and(eq(aiPrompts.id, promptId), eq(aiTrackers.projectId, projectId)),
    );
  if (!prompt) return null;
  const updatedAt = new Date().toISOString();
  const [override] = await db
    .insert(o)
    .values({
      promptId,
      priority: patch.priority ?? null,
      funnelStage: patch.funnelStage ?? null,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: o.promptId,
      set: {
        ...(patch.priority === undefined ? {} : { priority: patch.priority }),
        ...(patch.funnelStage === undefined
          ? {}
          : { funnelStage: patch.funnelStage }),
        updatedAt,
      },
    })
    .returning();
  const [classification] = await db
    .select()
    .from(c)
    .where(eq(c.promptId, promptId));
  return { override, classification: classification ?? null };
}

/**
 * Saves the tracker configuration and carries the person's own priority and
 * funnel stage from each edited prompt (fromId, now archived) to its
 * replacement (toId), which awaits an AI rating.
 */
async function saveConfigurationWithOverrides(
  rows: ConfigurationRows,
  edits: { fromId: string; toId: string }[],
): Promise<void> {
  const sources = new Map<string, OverrideRow>();
  for (const ids of chunk(
    edits.map((edit) => edit.fromId),
    IDS_PER_STATEMENT,
  )) {
    const found = await db.select().from(o).where(inArray(o.promptId, ids));
    for (const row of found) sources.set(row.promptId, row);
  }

  const now = new Date().toISOString();
  await runBatch((tx) => [
    ...writeConfiguration(tx, rows),
    ...edits.flatMap(({ fromId, toId }) => {
      const source = sources.get(fromId);
      if (!source) return [];
      return [
        tx
          .insert(o)
          .values({ ...source, promptId: toId, updatedAt: now })
          .onConflictDoNothing(),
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
  for (const ids of chunk(promptIds, IDS_PER_STATEMENT)) {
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
