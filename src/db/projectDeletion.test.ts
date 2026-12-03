import { eq, getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect, test } from "vitest";
import { projects } from "./app.schema";
// Knip counts every table as used only while no single member (schema.x) is read.
import * as schema from "./d1/schema";
import { createTestDb } from "./testDb";

const tables = Object.values(schema).filter((t) => is(t, SQLiteTable));

/** Projects, tables with a project_id column, and tables that reference one of those. */
function isProjectScoped(
  table: SQLiteTable,
  seen = new Set<SQLiteTable>(),
): boolean {
  if (seen.has(table)) return false;
  seen.add(table);
  return (
    table === projects ||
    Object.values(getTableColumns(table)).some(
      (c) => c.name === "project_id",
    ) ||
    getTableConfig(table).foreignKeys.some((fk) =>
      isProjectScoped(fk.reference().foreignTable, seen),
    )
  );
}

const defaults: Record<string, unknown> = {
  string: "x",
  number: 1,
  boolean: true,
  date: new Date(0),
  json: {},
};

function defaultValue(c: { enumValues?: string[]; dataType: string }) {
  return c.enumValues?.[0] ?? defaults[c.dataType];
}

test("deleting a project leaves no row in any table that belongs to it", async () => {
  const { db } = await createTestDb();
  const rows = new Map<SQLiteTable, Record<string, unknown> | null>();

  async function seed(table: SQLiteTable) {
    if (rows.has(table)) return;
    rows.set(table, null);
    const columns = getTableColumns(table);
    const row: Record<string, unknown> = {};
    for (const [key, c] of Object.entries(columns)) row[key] = defaultValue(c);
    for (const fk of getTableConfig(table).foreignKeys) {
      const { columns: cols, foreignColumns, foreignTable } = fk.reference();
      if (foreignTable !== table) {
        await seed(foreignTable);
        // Stands in for fkSafeOrder in scripts/migrate-d1-to-postgres.ts, which needs an acyclic graph.
        if (!rows.get(foreignTable)) throw new Error("Foreign-key cycle");
      }
      const parent = rows.get(foreignTable);
      cols.forEach((col, i) => {
        const key = Object.keys(columns).find((k) => columns[k] === col);
        const parentKey = Object.keys(getTableColumns(foreignTable)).find(
          (k) => getTableColumns(foreignTable)[k] === foreignColumns[i],
        );
        if (key && parentKey) row[key] = parent?.[parentKey] ?? null;
      });
    }
    await db.insert(table).values(row);
    rows.set(table, row);
  }

  const scoped = tables.filter((t) => isProjectScoped(t));
  for (const table of scoped) await seed(table);

  await db.delete(projects).where(eq(projects.id, "x"));

  const surviving: string[] = [];
  for (const table of scoped) {
    const found = await db
      .select({ one: sql`1` })
      .from(table)
      .limit(1);
    if (found.length) surviving.push(getTableName(table));
  }
  expect(scoped.map(getTableName)).toContain("growth_actions");
  expect(surviving).toEqual([]);
});
