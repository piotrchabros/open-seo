import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { numericNullsLast } from "@/client/components/table/nullSafeSort";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { exportRows } from "@/client/lib/exportRows";
import type { AiVisibilityMetricRow } from "@/shared/ai-visibility-metrics";
import { SentimentCounts } from "./SentimentSplit";

type GroupRow = AiVisibilityMetricRow & { subRows?: AiVisibilityMetricRow[] };

const percent = (value: number | null) => (value === null ? "—" : `${value}%`);
const position = (value: number | null) =>
  value === null ? "—" : String(value);

function numeric(
  id: "visibility" | "reachIndex" | "avgPosition" | "citationRate",
  label: string,
  format: (value: number | null) => string,
): ColumnDef<GroupRow> {
  return {
    id,
    accessorKey: id,
    sortingFn: numericNullsLast,
    header: ({ column }) => <SortableHeader column={column} label={label} />,
    cell: ({ row }) => format(row.original[id]),
  };
}

/** A topic stays when it matches; otherwise only if some prompt does. */
function filterGroups(
  byTopic: AiVisibilityMetricRow[],
  byPrompt: AiVisibilityMetricRow[],
  search: string,
): GroupRow[] {
  const term = search.trim().toLowerCase();
  const matches = (row: AiVisibilityMetricRow) =>
    row.label.toLowerCase().includes(term);
  const groups: GroupRow[] = [];
  for (const topic of byTopic) {
    const prompts = byPrompt.filter((prompt) => prompt.topic === topic.label);
    if (!term || matches(topic)) {
      groups.push({ ...topic, subRows: prompts });
      continue;
    }
    const hits = prompts.filter(matches);
    if (hits.length > 0) groups.push({ ...topic, subRows: hits });
  }
  return groups;
}

/** Topics expand to the prompts inside them; prompts open their prompt page. */
export function VisibilityByGroupTable({
  projectId,
  byTopic,
  byPrompt,
}: {
  projectId: string;
  byTopic: AiVisibilityMetricRow[];
  byPrompt: AiVisibilityMetricRow[];
}) {
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const data = useMemo(
    () => filterGroups(byTopic, byPrompt, search),
    [byTopic, byPrompt, search],
  );

  const columns = useMemo<ColumnDef<GroupRow>[]>(
    () => [
      {
        id: "label",
        accessorKey: "label",
        header: ({ column }) => (
          <SortableHeader column={column} label="Topic / Prompt" />
        ),
        cell: ({ row }) => {
          const { label, promptId } = row.original;
          if (row.depth === 0) {
            return (
              <span className="flex min-w-60 max-w-lg items-center gap-1 whitespace-normal text-sm font-medium">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-expanded={row.getIsExpanded()}
                  aria-label={`Show prompts in ${label}`}
                  onClick={row.getToggleExpandedHandler()}
                >
                  {row.getIsExpanded() ? <ChevronDown /> : <ChevronRight />}
                </Button>
                {label}
              </span>
            );
          }
          return (
            <span className="block max-w-lg whitespace-normal pl-8 text-sm">
              {promptId ? (
                <Link
                  to="/p/$projectId/ai-visibility/prompts/$promptId"
                  params={{ projectId, promptId }}
                  className="whitespace-pre-wrap text-primary hover:underline"
                  data-ph-mask
                >
                  {label}
                </Link>
              ) : (
                <span className="whitespace-pre-wrap" data-ph-mask>
                  {label}
                </span>
              )}
            </span>
          );
        },
      },
      numeric("visibility", "Visibility", percent),
      numeric("reachIndex", "Reach", percent),
      numeric("avgPosition", "Avg position", position),
      numeric("citationRate", "Citation rate", percent),
      {
        id: "sentiment",
        header: "Sentiment",
        enableSorting: false,
        cell: ({ row }) => (
          <SentimentCounts sentiment={row.original.sentiment} />
        ),
      },
      {
        id: "promptCount",
        accessorFn: (row) => row.promptCount,
        sortingFn: numericNullsLast,
        header: ({ column }) => (
          <SortableHeader column={column} label="Prompts" />
        ),
        cell: ({ row }) => row.original.promptCount ?? "",
      },
    ],
    [projectId],
  );

  const table = useDataTable({
    data,
    columns,
    // Searching opens every topic so the matching prompts are visible.
    state: search.trim() ? { sorting, expanded: true } : { sorting },
    onSortingChange: setSorting,
    getSubRows: (row) => row.subRows,
    withSorting: true,
    withExpanded: true,
  });

  const exportCsv = () =>
    exportRows({
      format: "csv",
      feature: "ai_visibility_groups",
      filename: "ai-visibility-topics",
      headers: [
        "Topic",
        "Prompt",
        "Visibility %",
        "Reach %",
        "Avg position",
        "Citation rate %",
        "Answers",
        "Positive",
        "Neutral",
        "Negative",
        "Not assessed",
      ],
      rows: data.flatMap((topic) =>
        [topic, ...(topic.subRows ?? [])].map((row) => [
          topic.label,
          row === topic ? null : row.label,
          row.visibility,
          row.reachIndex,
          row.avgPosition,
          row.citationRate,
          row.answers,
          row.sentiment.positive,
          row.sentiment.neutral,
          row.sentiment.negative,
          row.sentiment.unassessed,
        ]),
      ),
    });

  return (
    <DataTable
      table={table}
      isFiltered={search !== ""}
      onClearFilters={() => setSearch("")}
      empty={{
        title: "No topics or prompts",
        description: "Nothing matches your search.",
      }}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu actions={["csv"]} onExport={() => void exportCsv()} />
          }
        >
          <Input
            aria-label="Search topics or prompts"
            className="h-7 w-64"
            placeholder="Search topics or prompts"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </DataTableToolbar>
      }
    />
  );
}
