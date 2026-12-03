import { and, asc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { growthActions, growthSettings, projects } from "@/db/schema";

async function getSyncedAt(projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ syncedAt: growthSettings.actionsSyncedAt })
    .from(growthSettings)
    .where(eq(growthSettings.projectId, projectId));
  return row?.syncedAt ?? null;
}

async function setSyncedAt(projectId: string, now: string): Promise<void> {
  await db
    .insert(growthSettings)
    .values({ projectId, actionsSyncedAt: now })
    .onConflictDoUpdate({
      target: growthSettings.projectId,
      set: { actionsSyncedAt: now },
    });
}

/** Projects with at least one kept, finished or dismissed action, oldest sync first. */
async function listDueProjects(): Promise<string[]> {
  const rows = await db
    .select({ projectId: growthActions.projectId })
    .from(growthActions)
    .leftJoin(
      growthSettings,
      eq(growthSettings.projectId, growthActions.projectId),
    )
    .innerJoin(projects, eq(projects.id, growthActions.projectId))
    .where(
      and(
        isNull(projects.archivedAt),
        notInArray(growthActions.status, ["proposed", "no_longer_applies"]),
      ),
    )
    .groupBy(growthActions.projectId, growthSettings.actionsSyncedAt)
    .orderBy(
      sql`coalesce(${growthSettings.actionsSyncedAt}, '')`,
      asc(growthActions.projectId),
    );
  return rows.map((row) => row.projectId);
}

export const GrowthSettingsRepository = {
  getSyncedAt,
  setSyncedAt,
  listDueProjects,
};
