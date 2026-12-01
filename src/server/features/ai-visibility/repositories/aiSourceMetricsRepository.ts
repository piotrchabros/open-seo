import { eq, sql } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import { aiSourceDomainMetrics } from "@/db/schema";

/** Cached Visits & DR for the project's cited source domains. */
export async function listSourceDomainMetrics(projectId: string) {
  return db
    .select({
      domain: aiSourceDomainMetrics.domain,
      monthlyVisits: aiSourceDomainMetrics.monthlyVisits,
      domainRating: aiSourceDomainMetrics.domainRating,
      fetchedAt: aiSourceDomainMetrics.fetchedAt,
    })
    .from(aiSourceDomainMetrics)
    .where(eq(aiSourceDomainMetrics.projectId, projectId));
}

export async function upsertSourceDomainMetrics(
  projectId: string,
  rows: {
    domain: string;
    monthlyVisits: number | null;
    domainRating: number | null;
  }[],
  fetchedAt: string,
) {
  // D1 allows 100 bound parameters per statement: 6 per row.
  await runBatch((tx) =>
    chunk(rows, 15).map((part) =>
      tx
        .insert(aiSourceDomainMetrics)
        .values(
          part.map((row) => ({
            id: crypto.randomUUID(),
            projectId,
            ...row,
            fetchedAt,
          })),
        )
        .onConflictDoUpdate({
          target: [
            aiSourceDomainMetrics.projectId,
            aiSourceDomainMetrics.domain,
          ],
          set: {
            monthlyVisits: sql`excluded.monthly_visits`,
            domainRating: sql`excluded.domain_rating`,
            fetchedAt,
          },
        }),
    ),
  );
}
