import { marked, type MarkedToken } from "marked";
import { z } from "zod";
import {
  UNVERIFIED_MARK_CLOSE,
  UNVERIFIED_MARK_OPEN,
} from "@/types/schemas/content";
import {
  READINESS_CHECKS,
  type ReadinessCheck,
} from "@/types/schemas/readiness";
import { inline } from "./articleModel";

// Nullable, not optional: structured output needs every key present.
export const optimizeSchema = z.object({
  edits: z
    .array(
      z.object({
        action: z.enum(["replace", "insert_after"]),
        // Out-of-range edits are dropped in code, not a parse failure.
        block: z.number().int(),
        markdown: z.string().max(10_000),
        check: z.enum(READINESS_CHECKS).nullable(),
        summary: z.string().max(300),
        sourceIds: z.array(z.string()).max(10),
      }),
    )
    .max(30),
});
type OptimizeEdit = z.infer<typeof optimizeSchema>["edits"][number];

export type ChangeRow = {
  check: ReadinessCheck | null;
  summary: string;
  beforeText: string | null;
  afterText: string | null;
};

const lex = (markdown: string) =>
  marked.lexer(markdown.replace(/\r\n?/g, "\n"));

/** The original's top-level Markdown blocks, numbered from 1. */
export function numberBlocks(
  markdown: string,
): { block: number; markdown: string }[] {
  return lex(markdown)
    .filter((token) => token.type !== "space")
    .map((token, i) => ({ block: i + 1, markdown: token.raw.trimEnd() }));
}

const isMarked = (token: { type: string }): token is MarkedToken =>
  token.type === "paragraph" || token.type === "list";

/** Wraps each paragraph and list item in <mark data-unverified>. */
function markUnverified(markdown: string): string {
  return marked
    .lexer(markdown)
    .map((token) => {
      const tail = token.raw.match(/\n*$/)?.[0] ?? "";
      if (!isMarked(token)) return token.raw;
      if (token.type === "paragraph")
        return `${UNVERIFIED_MARK_OPEN}${inline(token.text)}${UNVERIFIED_MARK_CLOSE}${tail}`;
      if (token.type === "list") {
        const list = token;
        return (
          list.items
            .map(
              (item, i) =>
                `${list.ordered ? `${(list.start || 1) + i}.` : "-"} ${UNVERIFIED_MARK_OPEN}${inline(item.text)}${UNVERIFIED_MARK_CLOSE}`,
            )
            .join("\n") + tail
        );
      }
      return token.raw;
    })
    .join("");
}

/** Applies the model's edits; blocks no edit touches are kept byte for byte. */
export function applyEdits(
  markdown: string,
  edits: OptimizeEdit[],
  validIds: ReadonlySet<string>,
): { bodyMarkdown: string; changes: ChangeRow[]; dropped: number } {
  const tokens = lex(markdown);
  const raws = tokens.filter((t) => t.type !== "space").map((t) => t.raw);
  const replaced = new Map<number, string>();
  const inserted = new Map<number, string[]>();
  const changes: ChangeRow[] = [];
  let dropped = 0;

  for (const edit of edits) {
    const replace = edit.action === "replace";
    const text = edit.markdown.replace(/<\/mark>|<mark/gi, "").trim();
    if (
      !text ||
      edit.block < (replace ? 1 : 0) ||
      edit.block > raws.length ||
      (replace && replaced.has(edit.block))
    ) {
      dropped++;
      continue;
    }
    const verified = edit.sourceIds.some((id) => validIds.has(id));
    const rendered = verified ? text : markUnverified(text);
    if (replace) replaced.set(edit.block, rendered);
    else
      inserted.set(edit.block, [...(inserted.get(edit.block) ?? []), rendered]);
    changes.push({
      check: edit.check,
      summary: edit.summary,
      beforeText: replace ? raws[edit.block - 1].trim() : null,
      afterText: text,
    });
  }

  let out = "";
  let gap = false;
  const pushEdited = (md: string) => {
    if (out) out = out.replace(/\n*$/, "\n\n");
    out += md;
    gap = true;
  };
  const pushRaw = (raw: string) => {
    if (gap && !raw.startsWith("\n\n"))
      out += raw.startsWith("\n") ? "\n" : "\n\n";
    out += raw;
    gap = false;
  };

  for (const md of inserted.get(0) ?? []) pushEdited(md);
  let k = 0;
  for (const token of tokens) {
    if (token.type === "space") {
      pushRaw(token.raw);
      continue;
    }
    k++;
    const edited = replaced.get(k);
    if (edited !== undefined) pushEdited(edited);
    else pushRaw(token.raw);
    for (const md of inserted.get(k) ?? []) pushEdited(md);
  }
  if (gap) out += "\n";
  return { bodyMarkdown: out, changes, dropped };
}
