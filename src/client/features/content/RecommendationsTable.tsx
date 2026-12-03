import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { RowActionsMenu } from "@/client/components/RowActionsMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import {
  DataTableTabs,
  DataTableToolbar,
} from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { Input } from "@/client/components/ui/input";
import { TabsTrigger } from "@/client/components/ui/tabs";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import type {
  ContentRecommendationList,
  ContentRecommendationType,
  ContentRecommendationView,
} from "@/types/schemas/content";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import { PublishDialog } from "./PublishDialog";
import {
  useCreateContentItem,
  useRequestIndexing,
  useSetRecommendationStatus,
} from "./queries";

const EXPORT_ACTIONS: ExportFormat[] = ["csv"];

const CLOSE_OPTIONS = [
  { status: "done", label: "Mark done" },
  { status: "dismissed", label: "Dismiss" },
] as const;

type TabValue = "all" | ContentRecommendationType;

const TABS: Array<{ value: TabValue; label: string }> = [
  { value: "all", label: "All" },
  { value: "write", label: "Write" },
  { value: "publish", label: "Publish" },
  { value: "index", label: "Index" },
  { value: "optimize", label: "Optimize" },
  { value: "sponsor", label: "Sponsor" },
];

const TYPE_LABELS: Record<ContentRecommendationType, string> = {
  write: "Write",
  publish: "Publish",
  index: "Index",
  optimize: "Optimize",
  sponsor: "Sponsor",
};

const REASON_COPY: Record<string, string> = {
  brand_absent: "Your brand doesn't appear in AI answers to this prompt.",
  no_content:
    "You appear in some answers, but none of your articles targets this prompt.",
  brand_gap:
    "Brand analysis found competitors recommended instead of you here.",
  ready_not_published: "This article is ready but not published yet.",
  not_indexed: "Search Console reports this page as not indexed.",
  not_submitted: "This page hasn't been submitted for indexing yet.",
  no_citations_4_weeks:
    "Published over 4 weeks ago and not yet cited in any AI answer.",
  no_ads_collected_engine:
    "Ads were collected for this prompt and none were shown. This is for information only.",
};

const columnHelper = createColumnHelper<ContentRecommendationView>();

function reasonText(reasonKey: string) {
  return REASON_COPY[reasonKey] ?? "Recommended from your latest data.";
}

function recommendationText(rec: ContentRecommendationView) {
  const title = rec.itemTitle ?? "this article";
  switch (rec.type) {
    case "write":
      return "Write an article for this prompt";
    case "publish":
      return `Publish "${title}"`;
    case "index":
      return `Request indexing for "${title}"`;
    case "optimize":
      return `Optimize "${title}"`;
    case "sponsor":
      return "No one sponsors answers to this prompt yet";
  }
}

function exportRecommendations(
  recommendations: ContentRecommendationView[],
  format: ExportFormat,
) {
  return exportRows({
    format,
    feature: "content-recommendations",
    headers: ["Type", "Recommendation", "Prompt", "Article", "URL", "Why"],
    rows: recommendations.map((rec) => [
      TYPE_LABELS[rec.type],
      recommendationText(rec),
      rec.prompt,
      rec.itemTitle,
      rec.url,
      reasonText(rec.reasonKey),
    ]),
    filename: "content-recommendations",
  });
}

export function RecommendationsTable({
  projectId,
  recommendations,
  counts,
}: {
  projectId: string;
  recommendations: ContentRecommendationList["recommendations"];
  counts: ContentRecommendationList["counts"];
}) {
  const [tab, setTab] = useState<TabValue>("all");
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [publishing, setPublishing] =
    useState<ContentRecommendationView | null>(null);
  const requestIndexing = useRequestIndexing(projectId);
  const createItem = useCreateContentItem(projectId);
  const setStatus = useSetRecommendationStatus(projectId);
  const samAccess = useSamAccess(projectId);
  const cannotGenerate = createItem.isPending || samAccess.status !== "ready";
  const generateHint =
    samAccess.status === "setup"
      ? "An OpenRouter API key is needed to generate articles."
      : undefined;

  const columns = [
    columnHelper.accessor("type", {
      header: ({ column }) => <SortableHeader column={column} label="Type" />,
      cell: ({ getValue }) => (
        <Badge variant="outline">{TYPE_LABELS[getValue()]}</Badge>
      ),
    }),
    columnHelper.display({
      id: "recommendation",
      header: "Recommendation",
      cell: ({ row }) => (
        <div className="max-w-xs">
          <p className="font-medium break-words" data-ph-mask>
            {recommendationText(row.original)}
          </p>
          {row.original.type === "index" && row.original.url ? (
            <p className="truncate text-xs text-muted-foreground" data-ph-mask>
              {row.original.url}
            </p>
          ) : null}
        </div>
      ),
    }),
    columnHelper.accessor((rec) => rec.prompt ?? "", {
      id: "prompt",
      header: ({ column }) => (
        <SortableHeader column={column} label="Related prompt" />
      ),
      cell: ({ row }) =>
        row.original.promptId && row.original.prompt ? (
          <Link
            to="/p/$projectId/ai-visibility/prompts/$promptId"
            params={{ projectId, promptId: row.original.promptId }}
            className="block max-w-xs break-words underline-offset-4 hover:underline"
            data-ph-mask
          >
            {row.original.prompt}
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    }),
    columnHelper.accessor("reasonKey", {
      id: "why",
      header: "Why",
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="block max-w-xs text-xs">{reasonText(getValue())}</span>
      ),
    }),
    columnHelper.display({
      id: "action",
      header: "Action",
      cell: ({ row }) => {
        const rec = row.original;
        if (rec.type === "publish" && rec.contentItemId) {
          return (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPublishing(rec)}
            >
              Mark published…
            </Button>
          );
        }
        if (rec.type === "index" && rec.contentItemId) {
          const itemId = rec.contentItemId;
          return (
            <Button
              variant="outline"
              size="sm"
              disabled={requestIndexing.isPending}
              onClick={() => requestIndexing.mutate([itemId])}
            >
              Request indexing
            </Button>
          );
        }
        if (rec.type === "write" && rec.promptId) {
          const promptId = rec.promptId;
          return (
            <Button
              variant="outline"
              size="sm"
              disabled={cannotGenerate}
              title={generateHint}
              onClick={() => createItem.mutate({ origin: "prompt", promptId })}
            >
              Write
            </Button>
          );
        }
        if (rec.type === "optimize" && rec.url) {
          const sourceUrl = rec.url;
          return (
            <Button
              variant="outline"
              size="sm"
              disabled={cannotGenerate}
              title={generateHint}
              onClick={() =>
                createItem.mutate({
                  origin: "optimize",
                  sourceUrl,
                  revisesItemId: rec.contentItemId ?? undefined,
                })
              }
            >
              Optimize
            </Button>
          );
        }
        if (rec.type === "sponsor") {
          return (
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link to="/p/$projectId/ai-ads" params={{ projectId }} />}
            >
              See AI ads
            </Button>
          );
        }
        return null;
      },
    }),
    columnHelper.display({
      id: "menu",
      cell: ({ row }) => (
        <RowActionsMenu
          label={`Actions for ${recommendationText(row.original)}`}
        >
          {CLOSE_OPTIONS.map(({ status, label }) => (
            <DropdownMenuItem
              key={status}
              disabled={setStatus.isPending}
              onClick={() =>
                setStatus.mutate({ recommendationId: row.original.id, status })
              }
            >
              {label}
            </DropdownMenuItem>
          ))}
        </RowActionsMenu>
      ),
    }),
  ];

  const needle = search.trim().toLowerCase();
  const rows = recommendations.filter(
    (rec) =>
      (tab === "all" || rec.type === tab) &&
      (!needle ||
        [rec.prompt, rec.itemTitle, rec.url].some((value) =>
          value?.toLowerCase().includes(needle),
        )),
  );
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return (
    <>
      <DataTable
        table={table}
        empty={{
          title: "No recommendations yet",
          description:
            "Recommendations appear after prompt tracking has results, and as your articles move toward publication.",
        }}
        isFiltered={tab !== "all" || needle !== ""}
        onClearFilters={() => {
          setTab("all");
          setSearch("");
        }}
        toolbar={
          <>
            <DataTableTabs
              value={tab}
              onValueChange={(value) => {
                const next = TABS.find((item) => item.value === value);
                if (next) setTab(next.value);
              }}
              actions={
                <ExportMenu
                  actions={EXPORT_ACTIONS}
                  onExport={(format) =>
                    void exportRecommendations(rows, format)
                  }
                />
              }
            >
              {TABS.map(({ value, label }) => (
                <TabsTrigger key={value} value={value}>
                  {label} ({value === "all" ? total : counts[value]})
                </TabsTrigger>
              ))}
            </DataTableTabs>
            <DataTableToolbar>
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search prompt or article"
                aria-label="Search recommendations by prompt or article"
                className="w-56"
              />
            </DataTableToolbar>
          </>
        }
      />
      {publishing?.contentItemId ? (
        <PublishDialog
          projectId={projectId}
          item={{
            id: publishing.contentItemId,
            title: publishing.itemTitle ?? "",
            publicationUrl: publishing.url,
          }}
          onClose={() => setPublishing(null)}
        />
      ) : null}
    </>
  );
}
