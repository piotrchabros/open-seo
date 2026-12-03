import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { providerCost } from "@/client/features/ai-visibility/shared";
import { GetCreditsButton } from "@/client/features/billing/InsufficientCreditsError";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import type { TitleSuggestion } from "@/types/schemas/contentPlan";
import {
  topicTitlesQueryOptions,
  useCreateArticleFromTitle,
  usePolishTopicTitles,
} from "../queries";
import { NO_DATA } from "./labels";

function demandLabel({ volume, impressions }: TitleSuggestion) {
  if (volume !== null) return `${volume.toLocaleString()} searches/mo`;
  if (impressions !== null)
    return `${impressions.toLocaleString()} impressions`;
  return NO_DATA;
}

/** Title ideas for a topic, each one starts an article. */
export function TopicTitles({
  projectId,
  topicId,
}: {
  projectId: string;
  topicId: string;
}) {
  const query = useQuery(topicTitlesQueryOptions(projectId, topicId));
  const create = useCreateArticleFromTitle(projectId);
  const polish = usePolishTopicTitles(projectId);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const polishErrorCode = getErrorCode(polish.error);
  return (
    <QueryState
      query={query}
      errorFallback="Could not load title ideas."
      loading={<Skeleton className="h-24" aria-busy />}
    >
      {({ titles: ruleTitles, volumesMissing, polishEstimateUsd }) => {
        const polishedHere =
          polish.data && polish.variables.topicId === topicId
            ? polish.data
            : null;
        const titles = polishedHere ? polishedHere.titles : ruleTitles;
        return (
          <div className="space-y-2">
            {polishEstimateUsd !== null && ruleTitles.length > 0 ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  polish.reset();
                  setConfirmOpen(true);
                }}
              >
                Polish with AI
              </Button>
            ) : null}
            {confirmOpen && polishEstimateUsd !== null ? (
              <ConfirmDialog
                title="Polish titles"
                confirmLabel="Polish titles"
                pending={polish.isPending}
                onClose={() => setConfirmOpen(false)}
                onConfirm={() =>
                  polish.mutate(
                    { topicId, maxCostUsd: polishEstimateUsd },
                    {
                      onSuccess: () => setConfirmOpen(false),
                      onError: (error) => {
                        if (getErrorCode(error) === "VALIDATION_ERROR")
                          void query.refetch();
                      },
                    },
                  )
                }
              >
                {polish.isError ? (
                  <span className="mb-3 block text-destructive" role="alert">
                    {polishErrorCode === "VALIDATION_ERROR"
                      ? "The estimate changed. Review the new cost before starting."
                      : getStandardErrorMessage(polish.error)}{" "}
                    {polishErrorCode === "INSUFFICIENT_CREDITS" ? (
                      <GetCreditsButton />
                    ) : null}
                  </span>
                ) : null}
                {`Costs up to ${providerCost(polishEstimateUsd)}. A title that loses its keyword keeps the rule title.`}
              </ConfirmDialog>
            ) : null}
            {polishedHere && !polishedHere.titles.some((t) => t.polished) ? (
              <p className="text-xs text-muted-foreground">
                The model&apos;s titles did not pass the checks, so the rule
                titles are kept.
              </p>
            ) : null}
            {volumesMissing && titles.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                No search volumes for this topic yet, so Search Console
                impressions set the order.
              </p>
            ) : null}
            {titles.length === 0 ? (
              <p className="text-muted-foreground">
                No keywords to suggest titles from.
              </p>
            ) : (
              <ul className="space-y-3">
                {titles.map((suggestion) => (
                  <li
                    key={suggestion.title}
                    className="flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0" data-ph-mask>
                      <p>
                        {suggestion.title}
                        {suggestion.polished ? (
                          <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                            Polished
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {suggestion.keyword} · {demandLabel(suggestion)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={create.isPending}
                      pending={
                        create.isPending &&
                        create.variables.title === suggestion.title
                      }
                      onClick={() =>
                        create.mutate({
                          topicId,
                          title: suggestion.title,
                          keyword: suggestion.keyword,
                        })
                      }
                    >
                      Write this
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      }}
    </QueryState>
  );
}
