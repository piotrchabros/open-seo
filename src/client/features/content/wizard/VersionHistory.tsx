import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { QueryState } from "@/client/components/QueryState";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/client/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { formatRelativeTime } from "@/client/lib/relative-time";
import { saveContentVersion } from "@/serverFunctions/content";
import type { ContentItemView } from "@/types/schemas/content";
import {
  contentItemQueryOptions,
  contentVersionQueryOptions,
} from "../queries";
import { ArticlePreview } from "./ArticlePreview";

const KIND_LABELS = {
  generated: "Generated",
  revised: "Revised",
  edited: "Edited",
} as const;

export function VersionHistory({
  projectId,
  item,
}: {
  projectId: string;
  item: ContentItemView;
}) {
  const [viewingId, setViewingId] = useState<string | null>(null);
  const rows = item.versions.flatMap((version) =>
    version.kind === "generated" ||
    version.kind === "revised" ||
    version.kind === "edited"
      ? [{ ...version, kind: version.kind }]
      : [],
  );
  if (rows.length < 2) return null;

  return (
    <Collapsible className="rounded-lg border">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <ChevronRight className="size-4 transition-transform group-data-panel-open:rotate-90" />
        Version history ({rows.length})
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="space-y-1 px-4 pb-3">
          {rows.map((version) => (
            <li
              key={version.id}
              className="flex items-center justify-between gap-3 rounded-lg bg-foreground/5 px-3 py-2 text-sm"
            >
              <span>
                {KIND_LABELS[version.kind]}
                <span className="text-muted-foreground">
                  {" "}
                  · {formatRelativeTime(version.createdAt)}
                </span>
              </span>
              {version.id === item.latest?.id ? (
                <Badge variant="soft">Current</Badge>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setViewingId(version.id)}
                >
                  View
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
      {viewingId && (
        <VersionDialog
          projectId={projectId}
          itemId={item.id}
          versionId={viewingId}
          onClose={() => setViewingId(null)}
        />
      )}
    </Collapsible>
  );
}

function VersionDialog({
  projectId,
  itemId,
  versionId,
  onClose,
}: {
  projectId: string;
  itemId: string;
  versionId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery(
    contentVersionQueryOptions(projectId, itemId, versionId),
  );
  const restore = useMutation({
    mutationFn: (bodyMarkdown: string) =>
      saveContentVersion({ data: { projectId, itemId, bodyMarkdown } }),
    onSuccess: (view) => {
      queryClient.setQueryData(
        contentItemQueryOptions(projectId, itemId).queryKey,
        view,
      );
      onClose();
      toast.success("Version restored.");
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Earlier version</DialogTitle>
        </DialogHeader>
        <QueryState query={query} errorFallback="Could not load this version.">
          {(version) => (
            <>
              <div className="max-h-[60vh] overflow-y-auto rounded-lg border p-4 text-sm">
                <ArticlePreview body={version.bodyMarkdown} />
              </div>
              <DialogFooter>
                <Button
                  pending={restore.isPending}
                  onClick={() => restore.mutate(version.bodyMarkdown)}
                >
                  Restore this version
                </Button>
              </DialogFooter>
            </>
          )}
        </QueryState>
      </DialogContent>
    </Dialog>
  );
}
