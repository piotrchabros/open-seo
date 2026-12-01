import { AppError } from "@/server/lib/errors";

type PageCursor = { createdAt: string; id: string };

/** Keyset cursor for lists ordered by (createdAt, id). */
export function encodeCursor(row: PageCursor): string {
  return `${row.createdAt}|${row.id}`;
}

export function decodeCursor(cursor: string): PageCursor {
  const split = cursor.lastIndexOf("|");
  if (split <= 0 || split === cursor.length - 1) {
    throw new AppError("VALIDATION_ERROR", "Invalid cursor.");
  }
  return { createdAt: cursor.slice(0, split), id: cursor.slice(split + 1) };
}
