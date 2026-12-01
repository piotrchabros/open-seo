import { sql, type AnyColumn, type SQL } from "drizzle-orm";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Case-insensitive substring match, portable across SQLite and Postgres. */
export function containsText(column: AnyColumn, needle: string): SQL {
  return sql`lower(${column}) like ${`%${escapeLike(needle.toLocaleLowerCase())}%`} escape '\\'`;
}
