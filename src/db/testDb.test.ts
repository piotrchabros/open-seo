import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTestDb } from "./testDb";

it("rejects a statement over D1's 100 bound parameters", async () => {
  const { db } = await createTestDb();
  const select = (count: number) =>
    db.all(sql`SELECT 1 WHERE 0 IN ${Array<number>(count).fill(1)}`);

  await expect(select(100)).resolves.toEqual([]);
  await expect(select(101)).rejects.toThrow("100 bound parameters");
});
