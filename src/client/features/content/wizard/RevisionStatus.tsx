import type { ContentItemView } from "@/types/schemas/content";

const redRules = (count: number) =>
  `${count} red ${count === 1 ? "rule" : "rules"}`;

/** What the last generation's revision round did, for the editor header. */
export function RevisionStatus({
  item,
}: {
  item: Pick<ContentItemView, "revision" | "generationStatus">;
}) {
  const { revision } = item;
  // A running generation replaces the outcome when it saves.
  if (!revision || item.generationStatus) return null;
  const { status, redBefore, redAfter } = revision;
  const text =
    status === "used"
      ? `Revised for SEO: ${redRules(redBefore)} → ${redAfter ?? 0}`
      : status === "skipped"
        ? `SEO revision skipped, not enough credits (${redRules(redBefore)})`
        : `SEO revision not used, first draft kept (${redRules(redBefore)}${
            redAfter === null ? "" : ` → ${redAfter}`
          })`;
  return <span className="tabular-nums">{text}</span>;
}
