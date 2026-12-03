import { eq } from "drizzle-orm";
import { chunk } from "remeda";
import type { runBatch } from "@/db/runBatch";
import { aiFanOutQueries } from "@/db/schema";

type Tx = Parameters<Parameters<typeof runBatch>[0]>[0];

/** Statements that replace an answer's fan-out queries, for the caller's batch. */
export function replaceFanOutQueries(
  tx: Tx,
  observationId: string,
  rows: (typeof aiFanOutQueries.$inferInsert)[],
) {
  return [
    tx
      .delete(aiFanOutQueries)
      .where(eq(aiFanOutQueries.observationId, observationId)),
    // D1 allows 100 bound parameters per statement: 5 columns per query.
    ...chunk(rows, 20).map((part) => tx.insert(aiFanOutQueries).values(part)),
  ];
}
