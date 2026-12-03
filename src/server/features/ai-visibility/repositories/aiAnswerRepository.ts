import { eq } from "drizzle-orm";
import { chunk } from "remeda";
import { runBatch } from "@/db/runBatch";
import {
  aiObservations,
  aiSources,
  aiMatches,
  aiSponsoredPlacements,
  type aiFanOutQueries,
} from "@/db/schema";
import { replaceFanOutQueries } from "./aiFanOutRepository";
import type { ObservationRow } from "./aiVisibilityConfigurationRepository";

/** Replaces an answer's evidence, so a retried collect step stays idempotent. */
export async function persistAnswer(input: {
  observationId: string;
  values: Partial<ObservationRow>;
  sources: (typeof aiSources.$inferInsert)[];
  matches: (typeof aiMatches.$inferInsert)[];
  placements?: (typeof aiSponsoredPlacements.$inferInsert)[];
  fanOutQueries?: (typeof aiFanOutQueries.$inferInsert)[];
}) {
  await runBatch((tx) => [
    tx
      .delete(aiSources)
      .where(eq(aiSources.observationId, input.observationId)),
    tx
      .delete(aiMatches)
      .where(eq(aiMatches.observationId, input.observationId)),
    tx
      .delete(aiSponsoredPlacements)
      .where(eq(aiSponsoredPlacements.observationId, input.observationId)),
    // Multi-row inserts keep the transaction to a few round trips, so a
    // collect step saving many answers does not hold pooled connections. D1
    // allows 100 bound parameters per statement: 6 columns per source and 8
    // per match or sponsored placement.
    ...chunk(input.sources, 16).map((rows) =>
      tx.insert(aiSources).values(rows),
    ),
    ...chunk(input.matches, 12).map((rows) =>
      tx.insert(aiMatches).values(rows),
    ),
    ...chunk(input.placements ?? [], 12).map((rows) =>
      tx.insert(aiSponsoredPlacements).values(rows),
    ),
    ...replaceFanOutQueries(tx, input.observationId, input.fanOutQueries ?? []),
    tx
      .update(aiObservations)
      .set(input.values)
      .where(eq(aiObservations.id, input.observationId)),
  ]);
}
