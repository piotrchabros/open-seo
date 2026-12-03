import { getTableColumns, inArray, sql, type Table } from "drizzle-orm";
import { chunk, mapValues, omit, sortBy } from "remeda";
import { runBatch } from "@/db/runBatch";
import { growthActionEvidence, growthActionTargets } from "@/db/schema";
import type { Tx } from "./growthActionSourceWrites";

// D1 caps a statement at 100 bound parameters. Per row: a target binds up to
// 8 columns and evidence 15.
export const IDS_PER_STATEMENT = 90;
const TARGETS_PER_INSERT = 12;
const EVIDENCE_PER_INSERT = 6;

export const STATEMENTS_PER_BATCH = 50;

/** An upsert's SET for every column but the ones that identify the row. */
function excluded(table: Table, identity: string[]) {
  return mapValues(
    omit(getTableColumns(table), identity),
    (column) => sql`excluded.${sql.identifier(column.name)}`,
  );
}

/** Upserts on the per-action keys; repeating any part of it is harmless. */
export async function saveDetails(input: {
  targets: (typeof growthActionTargets.$inferInsert)[];
  deleteTargetIds: string[];
  evidence: (typeof growthActionEvidence.$inferInsert)[];
}): Promise<void> {
  const t = growthActionTargets;
  const e = growthActionEvidence;
  const deleteIds = sortBy(input.deleteTargetIds, (id) => id);
  const targets = sortBy(input.targets, (row) => row.actionId + row.targetKey);
  const evidence = sortBy(
    input.evidence,
    (row) => row.actionId + row.evidenceKey,
  );
  const build = [
    ...chunk(deleteIds, IDS_PER_STATEMENT).map(
      (ids) => (tx: Tx) => tx.delete(t).where(inArray(t.id, ids)),
    ),
    ...chunk(targets, TARGETS_PER_INSERT).map(
      (rows) => (tx: Tx) =>
        tx
          .insert(t)
          .values(rows)
          .onConflictDoUpdate({
            target: [t.actionId, t.targetKey],
            set: excluded(t, ["id", "actionId", "targetKey"]),
          }),
    ),
    ...chunk(evidence, EVIDENCE_PER_INSERT).map(
      (rows) => (tx: Tx) =>
        tx
          .insert(e)
          .values(rows)
          .onConflictDoUpdate({
            target: [e.actionId, e.evidenceKey],
            set: excluded(e, ["id", "actionId", "evidenceKey"]),
          }),
    ),
  ];
  for (const part of chunk(build, STATEMENTS_PER_BATCH)) {
    await runBatch((tx) => part.map((statement) => statement(tx)));
  }
}
