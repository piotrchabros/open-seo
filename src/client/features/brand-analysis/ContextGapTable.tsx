import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/client/components/ui/sheet";
import { formatStartedAt } from "@/client/features/audit/shared";
import { contentQueryKey } from "@/client/features/content/queries";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import { createGapRecommendation } from "@/serverFunctions/brandAnalysis";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import { AI_ENGINE_LABELS } from "@/shared/ai-visibility";
import {
  gapSeverity,
  type BrandAnalysisTopicView,
  type BrandGapSeverity,
} from "@/types/schemas/brandAnalysis";
import { brandGapEvidenceQueryOptions } from "./queries";

const EXPORT_ACTIONS: ExportFormat[] = ["csv"];
const EXCERPT_LENGTH = 400;

const SEVERITY_BAR: Record<BrandGapSeverity, string> = {
  critical: "bg-destructive",
  moderate: "bg-amber-500",
  low: "bg-muted-foreground/50",
};

const columnHelper = createColumnHelper<BrandAnalysisTopicView>();

function leaderText(topic: BrandAnalysisTopicView) {
  const position =
    topic.leaderAvgPosition === null
      ? ""
      : ` · avg pos ${topic.leaderAvgPosition.toFixed(1)}`;
  return `${topic.leaderName} · ${topic.leaderEngines}/${topic.enginesTotal} models${position}`;
}

function excerpt(markdown: string | null) {
  if (!markdown) return "No answer text stored.";
  const text = markdown.trim();
  return text.length > EXCERPT_LENGTH
    ? `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…`
    : text;
}

function exportTopics(topics: BrandAnalysisTopicView[], format: ExportFormat) {
  return exportRows({
    format,
    feature: "brand-analysis-gaps",
    headers: [
      "Topic",
      "Prompts",
      "Leader",
      "Leader domain",
      "Leader models",
      "Total models",
      "Leader avg position",
      "Gap %",
      "Severity",
      "Why the leader wins",
      "Why we are missing",
    ],
    rows: topics.map((t) => [
      t.topic,
      t.promptCount,
      t.leaderName,
      t.leaderDomain,
      t.leaderEngines,
      t.enginesTotal,
      t.leaderAvgPosition,
      t.gapPct,
      gapSeverity(t.gapPct),
      t.whyLeaderWins,
      t.whyWeMiss,
    ]),
    filename: "brand-analysis-gaps",
  });
}

function WriteForGapButton({
  projectId,
  topic,
  disabled,
}: {
  projectId: string;
  topic: BrandAnalysisTopicView;
  disabled: boolean;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () =>
      createGapRecommendation({
        data: { projectId, topicId: topic.id, gapPct: topic.gapPct },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      toast.success("Added to your content recommendations");
    },
    onError: (error) => {
      toast.error(
        getErrorCode(error) === "CONFLICT"
          ? "You already have an article for this gap's prompt."
          : getStandardErrorMessage(error, "Could not add the recommendation."),
      );
    },
  });

  if (mutation.isSuccess) {
    return (
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={<Link to="/p/$projectId/content" params={{ projectId }} />}
      >
        Open content
      </Button>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={disabled || mutation.isPending}
      onClick={() => mutation.mutate()}
    >
      Write for this gap
    </Button>
  );
}

function GapEvidenceSheet({
  projectId,
  topic,
  onClose,
}: {
  projectId: string;
  topic: BrandAnalysisTopicView | null;
  onClose: () => void;
}) {
  const evidence = useQuery({
    ...brandGapEvidenceQueryOptions(projectId, topic?.id ?? ""),
    enabled: topic !== null,
  });

  return (
    <Sheet
      open={topic !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="overflow-y-auto">
        {topic ? (
          <>
            <SheetHeader>
              <SheetTitle className="pr-8 break-words">
                {topic.topic}
              </SheetTitle>
              <SheetDescription>
                Answers where {topic.leaderName} was recommended instead of your
                brand
              </SheetDescription>
              <div>
                <WriteForGapButton
                  key={topic.id}
                  projectId={projectId}
                  topic={topic}
                  disabled={
                    evidence.isPending ||
                    evidence.isError ||
                    evidence.data.length === 0
                  }
                />
              </div>
            </SheetHeader>
            <div className="px-4 pb-4">
              {evidence.isPending ? (
                <p className="text-sm text-muted-foreground">
                  Loading answers…
                </p>
              ) : evidence.isError ? (
                <p className="text-sm text-destructive">
                  {getStandardErrorMessage(
                    evidence.error,
                    "Could not load the answers.",
                  )}
                </p>
              ) : evidence.data.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No answers stored for this topic.
                </p>
              ) : (
                <ul className="space-y-4 text-sm">
                  {evidence.data.map((answer) => (
                    <li key={answer.observationId} className="space-y-1">
                      <p className="text-xs text-muted-foreground">
                        {AI_ENGINE_LABELS[answer.engine]}
                        {answer.collectedAt
                          ? ` · ${formatStartedAt(answer.collectedAt)}`
                          : ""}
                      </p>
                      <Link
                        to="/p/$projectId/ai-visibility/prompts/$promptId"
                        params={{ projectId, promptId: answer.promptId }}
                        className="font-medium underline-offset-4 hover:underline"
                        data-ph-mask
                      >
                        {answer.prompt}
                      </Link>
                      <p
                        className="whitespace-pre-wrap text-muted-foreground"
                        data-ph-mask
                      >
                        {excerpt(answer.answerMarkdown)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export function ContextGapTable({
  projectId,
  topics,
}: {
  projectId: string;
  topics: BrandAnalysisTopicView[];
}) {
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "gapPct", desc: true },
  ]);
  const [openId, setOpenId] = useState<string | null>(null);

  const columns = [
    columnHelper.accessor("topic", {
      header: ({ column }) => <SortableHeader column={column} label="Topic" />,
      cell: ({ row }) => (
        <div className="max-w-xs">
          <p className="font-medium break-words">{row.original.topic}</p>
          <p className="text-xs text-muted-foreground">
            {row.original.promptCount} prompts
          </p>
        </div>
      ),
    }),
    columnHelper.accessor("leaderName", {
      id: "leader",
      header: ({ column }) => <SortableHeader column={column} label="Leader" />,
      cell: ({ row }) => (
        <span
          className="inline-block rounded-full border px-2 py-0.5 text-xs"
          title={row.original.leaderDomain}
        >
          {leaderText(row.original)}
        </span>
      ),
    }),
    columnHelper.accessor("gapPct", {
      header: ({ column }) => <SortableHeader column={column} label="Gap" />,
      cell: ({ getValue }) => {
        const gap = getValue();
        const severity = gapSeverity(gap);
        return (
          <div className="flex w-28 items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full ${severity ? SEVERITY_BAR[severity] : ""}`}
                style={{ width: `${Math.min(100, Math.max(0, gap))}%` }}
              />
            </div>
            <span className="text-xs tabular-nums">{Math.round(gap)}%</span>
          </div>
        );
      },
    }),
    columnHelper.accessor("whyLeaderWins", {
      header: "Why the leader wins",
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="block max-w-xs text-xs">{getValue() ?? "—"}</span>
      ),
    }),
    columnHelper.accessor("whyWeMiss", {
      header: "Why we are missing",
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="block max-w-xs text-xs">
          {getValue() ?? "Not explained"}
        </span>
      ),
    }),
  ];

  const needle = search.trim().toLowerCase();
  const rows = needle
    ? topics.filter((t) =>
        [t.topic, t.leaderName, t.leaderDomain].some((value) =>
          value.toLowerCase().includes(needle),
        ),
      )
    : topics;
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  return (
    <>
      <DataTable
        table={table}
        empty={{ title: "No context gaps found" }}
        isFiltered={needle !== ""}
        onClearFilters={() => setSearch("")}
        onRowClick={(row) => setOpenId(row.id)}
        activeRowId={openId ?? undefined}
        toolbar={
          <DataTableToolbar
            actions={
              <ExportMenu
                actions={EXPORT_ACTIONS}
                onExport={(format) => void exportTopics(rows, format)}
              />
            }
          >
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search topic or leader"
              aria-label="Search context gaps by topic or leader"
              className="w-56"
            />
          </DataTableToolbar>
        }
      />
      <GapEvidenceSheet
        projectId={projectId}
        topic={topics.find((t) => t.id === openId) ?? null}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}
