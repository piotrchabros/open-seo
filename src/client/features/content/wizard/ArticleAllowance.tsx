import type { ContentItemView } from "@/types/schemas/content";

export function ArticleAllowance({
  item,
}: {
  item: Pick<ContentItemView, "articleUsage" | "estimatedCredits">;
}) {
  const { articleUsage: usage, estimatedCredits } = item;
  if (usage.limit === null && estimatedCredits === null) return null;
  const parts: string[] = [];
  if (estimatedCredits !== null)
    parts.push(`About ${estimatedCredits} credits`);
  if (usage.limit !== null) {
    const resets = new Date(usage.resetsAt).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    parts.push(
      `${usage.used} / ${usage.limit} articles this month, resets ${resets}`,
    );
  }
  return <p className="text-xs text-muted-foreground">{parts.join(" · ")}</p>;
}
