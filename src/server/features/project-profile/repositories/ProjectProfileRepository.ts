import { eq } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import { projectProfileLinks, projectProfiles } from "@/db/schema";
import type { ProjectProfile } from "@/types/schemas/projectProfile";

type ProfileRow = typeof projectProfiles.$inferSelect;

async function getProfile(
  projectId: string,
): Promise<{ profile: ProfileRow | null; links: string[] }> {
  const [[profile], links] = await Promise.all([
    db
      .select()
      .from(projectProfiles)
      .where(eq(projectProfiles.projectId, projectId))
      .limit(1),
    db
      .select({ url: projectProfileLinks.url })
      .from(projectProfileLinks)
      .where(eq(projectProfileLinks.projectId, projectId)),
  ]);
  return { profile: profile ?? null, links: links.map((row) => row.url) };
}

/** One atomic batch: upsert the profile and replace its sameAs links. */
async function saveProfile(
  projectId: string,
  profile: ProjectProfile,
  meta: { updatedAt: string; updatedBy: ProfileRow["updatedBy"] },
) {
  const { sameAs, ...fields } = profile;
  const values = { ...fields, ...meta };
  await runBatch((tx) => [
    tx
      .insert(projectProfiles)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: projectProfiles.projectId, set: values }),
    tx
      .delete(projectProfileLinks)
      .where(eq(projectProfileLinks.projectId, projectId)),
    // 3 bound parameters per row, at most 30 rows: under D1's 100 limit.
    ...chunk(sameAs, 30).map((urls) =>
      tx
        .insert(projectProfileLinks)
        .values(
          urls.map((url) => ({ id: crypto.randomUUID(), projectId, url })),
        ),
    ),
  ]);
}

export const ProjectProfileRepository = { getProfile, saveProfile };
