import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { schemaChecks } from "@/db/schema";

/** The check's status and root, for a re-check that follows it. */
export async function getCheck(projectId: string, checkId: string) {
  const [check] = await db
    .select({
      id: schemaChecks.id,
      status: schemaChecks.status,
      rootUrl: schemaChecks.rootUrl,
      createdAt: schemaChecks.createdAt,
    })
    .from(schemaChecks)
    .where(
      and(eq(schemaChecks.id, checkId), eq(schemaChecks.projectId, projectId)),
    );
  return check ?? null;
}
