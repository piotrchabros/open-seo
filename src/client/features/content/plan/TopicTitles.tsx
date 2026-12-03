import { useQuery } from "@tanstack/react-query";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import type { TitleSuggestion } from "@/types/schemas/contentPlan";
import { topicTitlesQueryOptions, useCreateArticleFromTitle } from "../queries";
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
  return (
    <QueryState
      query={query}
      errorFallback="Could not load title ideas."
      loading={<Skeleton className="h-24" aria-busy />}
    >
      {({ titles, volumesMissing }) => (
        <div className="space-y-2">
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
                    <p>{suggestion.title}</p>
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
      )}
    </QueryState>
  );
}
