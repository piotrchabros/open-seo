import { and, eq, inArray } from "drizzle-orm";
import { runBatch, DB_BATCH_SIZE } from "@/db/runBatch";
import { auditPages } from "@/db/schema";

// One statement per count value and chunk of ids, under D1's ~100 bound
// parameters a statement (the audit id and the count take two).
const IDS_PER_STATEMENT = 95;

/** Stores how many crawled pages link to each page, from the scratchpad's link graph. */
export async function setInboundLinkCounts(
  auditId: string,
  rows: { pageId: string; count: number }[],
): Promise<void> {
  const byCount = new Map<number, string[]>();
  for (const row of rows) {
    const ids = byCount.get(row.count) ?? [];
    ids.push(row.pageId);
    byCount.set(row.count, ids);
  }
  const updates = [...byCount].flatMap(([count, ids]) =>
    Array.from(
      { length: Math.ceil(ids.length / IDS_PER_STATEMENT) },
      (_, i) => ({
        count,
        ids: ids.slice(i * IDS_PER_STATEMENT, (i + 1) * IDS_PER_STATEMENT),
      }),
    ),
  );
  for (let i = 0; i < updates.length; i += DB_BATCH_SIZE) {
    await runBatch((tx) =>
      updates.slice(i, i + DB_BATCH_SIZE).map((update) =>
        tx
          .update(auditPages)
          .set({ inboundLinkCount: update.count })
          .where(
            and(
              eq(auditPages.auditId, auditId),
              inArray(auditPages.id, update.ids),
            ),
          ),
      ),
    );
  }
}
