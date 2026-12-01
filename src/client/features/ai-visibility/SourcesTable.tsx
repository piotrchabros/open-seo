import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  createColumnHelper,
  type OnChangeFn,
  type SortingState,
} from "@tanstack/react-table";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Button } from "@/client/components/ui/button";
import {
  AI_ENGINE_LABELS,
  type AiEngine,
  type AiPrompt,
  type AiSourceRow,
} from "@/shared/ai-visibility";
import type { AiPageSourcesInput } from "@/types/schemas/ai-visibility";
import { EngineLabel } from "./EngineLabel";

const columnHelper = createColumnHelper<AiSourceRow>();

// Sortable column ids are the server's sort fields; sorting re-queries all
// sources, not just the loaded page.
type SourceSortField = NonNullable<AiPageSourcesInput["sort"]>;

export function SourcesTable({
  projectId,
  prompts,
  rows,
  groupBy,
  engines,
  sorting,
  onSortingChange,
}: {
  projectId: string;
  prompts: AiPrompt[];
  rows: AiSourceRow[];
  groupBy: "url" | "domain";
  engines: AiEngine[];
  sorting: SortingState;
  onSortingChange: OnChangeFn<SortingState>;
}) {
  const showMetrics = rows.some(
    (row) => row.domainRating !== undefined || row.monthlyVisits !== undefined,
  );
  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.title || row.url || row.domain, {
        id: "source" satisfies SourceSortField,
        sortDescFirst: false,
        header: ({ column }) => (
          <SortableHeader
            column={column}
            label={groupBy === "domain" ? "Domain" : "Cited page"}
          />
        ),
        meta: { cellClassName: "min-w-60 max-w-lg whitespace-normal" },
        cell: ({ row }) => (
          <>
            <SafeExternalLink
              url={row.original.url || `https://${row.original.domain}`}
              label={row.getValue<string>("source")}
              className="flex items-start gap-1.5 break-all text-sm text-primary hover:underline"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {row.original.domain}
            </p>
          </>
        ),
      }),
      columnHelper.accessor("ownership", {
        header: "Ownership",
        enableSorting: false,
        meta: { cellClassName: "whitespace-nowrap text-xs" },
        cell: ({ getValue }) =>
          getValue() === "own"
            ? "Your domain"
            : getValue() === "competitor"
              ? "Competitor"
              : "Third party",
      }),
      columnHelper.accessor("answerCount", {
        id: "answers" satisfies SourceSortField,
        sortDescFirst: true,
        header: ({ column }) => (
          <SortableHeader column={column} label="Answers" />
        ),
      }),
      columnHelper.accessor("promptCount", {
        header: "Prompts",
        enableSorting: false,
      }),
      columnHelper.display({
        id: "engines",
        header: "Engines",
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-3">
            {engines.map((tracked) => {
              const count = row.original.engines.find(
                (item) => item.engine === tracked,
              )?.answerCount;
              return (
                <span
                  key={tracked}
                  title={AI_ENGINE_LABELS[tracked]}
                  className={`flex items-center gap-1 text-xs tabular-nums ${count ? "" : "text-muted-foreground/60"}`}
                >
                  <EngineLabel engine={tracked} />
                  {count ?? "–"}
                </span>
              );
            })}
          </div>
        ),
      }),
      ...(showMetrics
        ? [
            columnHelper.accessor("monthlyVisits", {
              id: "visits" satisfies SourceSortField,
              sortDescFirst: true,
              header: ({ column }) => (
                <SortableHeader
                  column={column}
                  label="Visits"
                  title="Estimated monthly organic visits (DataForSEO)"
                />
              ),
              meta: { cellClassName: "tabular-nums" },
              cell: ({ getValue }) => getValue()?.toLocaleString() ?? "–",
            }),
            columnHelper.accessor("domainRating", {
              id: "rating" satisfies SourceSortField,
              sortDescFirst: true,
              header: ({ column }) => (
                <SortableHeader
                  column={column}
                  label="DR"
                  title="DataForSEO domain rank, 0–100"
                />
              ),
              meta: { cellClassName: "tabular-nums" },
              cell: ({ getValue }) => getValue() ?? "–",
            }),
          ]
        : []),
      columnHelper.display({
        id: "expand",
        header: "",
        meta: { cellClassName: "w-10" },
        cell: ({ row }) => (
          // The click bubbles to the row, which does the toggling.
          <Button
            variant="ghost"
            size="icon-sm"
            aria-expanded={row.getIsExpanded()}
            aria-label={`Show prompts that cited ${row.getValue<string>("source")}`}
          >
            {row.getIsExpanded() ? <ChevronDown /> : <ChevronRight />}
          </Button>
        ),
      }),
    ],
    [groupBy, engines, showMetrics],
  );
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.key,
    state: { sorting },
    onSortingChange,
    manualSorting: true,
    enableSortingRemoval: false,
    withExpanded: true,
  });

  return (
    <DataTable
      table={table}
      empty={{ title: "No citations match these filters." }}
      onRowClick={(row, event) => {
        // Opening the cited page should not also toggle the row.
        if (!(event.target instanceof Element && event.target.closest("a")))
          row.toggleExpanded();
      }}
      renderExpandedRow={(row) =>
        prompts
          .filter((prompt) => row.original.promptIds.includes(prompt.id))
          .map((prompt) => (
            <Link
              key={prompt.id}
              to="/p/$projectId/ai-visibility/prompts/$promptId"
              params={{ projectId, promptId: prompt.id }}
              className="block py-1.5 pl-4 text-sm whitespace-pre-wrap"
              data-ph-mask
            >
              {prompt.text}
            </Link>
          ))
      }
    />
  );
}
