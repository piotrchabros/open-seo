import type { ContentItemView } from "@/types/schemas/content";

export function ArticleAllowance({
  usage,
}: {
  usage: ContentItemView["articleUsage"];
}) {
  if (usage.limit === null) return null;
  const resets = new Date(usage.resetsAt).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return (
    <p className="text-xs text-muted-foreground">
      {usage.used} / {usage.limit} articles this month, resets {resets}
    </p>
  );
}
