import { useMemo, useState } from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ExportMenu } from "@/client/components/ExportMenu";
import { QueryState } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { exportRows } from "@/client/lib/exportRows";
import {
  EFFORT_LEVELS,
  GROWTH_ACTION_TYPES,
  OPPORTUNITY_LEVELS,
  type ActionsSearch,
} from "@/types/schemas/growthActions";
import type {
  GrowthAnalysisAction,
  GrowthAnalysisResult,
} from "@/types/schemas/growthAnalysis";
import { EvidenceList, RankFactors } from "./ActionEvidence";
import { FilterSelect } from "./FilterSelect";
import {
  ANALYSIS_INPUT_STATUS_LABELS,
  ANALYSIS_OUTCOME_LABELS,
  ANALYSIS_TEXT_SOURCE_LABELS,
  EFFORT_LABELS,
  formatDay,
  OPPORTUNITY_LABELS,
  RETURN_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
} from "./labels";
import { growthActionQueryOptions } from "./queries";

const TYPE_OPTIONS = GROWTH_ACTION_TYPES.map((value) => ({
  value,
  label: TYPE_LABELS[value],
}));

function ActionWhy({
  projectId,
  actionId,
}: {
  projectId: string;
  actionId: string;
}) {
  const query = useQuery(growthActionQueryOptions(projectId, actionId));
  return (
    <QueryState query={query} errorFallback="Could not load the evidence.">
      {(action) => (
        <div className="space-y-3 py-1">
          <p className="text-sm font-medium">Current rank and evidence</p>
          <RankFactors
            factors={action.factors}
            score={action.score}
            smallSample={action.smallSample}
          />
          <EvidenceList projectId={projectId} evidence={action.evidence} />
        </div>
      )}
    </QueryState>
  );
}

export function AnalysisActionsTable({
  projectId,
  actions,
  search,
  onSearchChange,
}: {
  projectId: string;
  actions: GrowthAnalysisAction[];
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
}) {
  // The box keeps its own text, so a URL update never moves the cursor.
  const [query, setQuery] = useState(search.q ?? "");
  const { type } = search;

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return actions.filter(
      (action) =>
        (!type || action.type === type) &&
        (!needle ||
          `${action.title} ${action.reason}`.toLowerCase().includes(needle)),
    );
  }, [actions, query, type]);

  const columns = useMemo<ColumnDef<GrowthAnalysisAction>[]>(
    () => [
      {
        id: "expand",
        size: 28,
        enableSorting: false,
        header: () => null,
        cell: ({ row }) =>
          row.getIsExpanded() ? (
            <ChevronDown className="size-4" />
          ) : (
            <ChevronRight className="size-4" />
          ),
      },
      {
        accessorKey: "rank",
        header: ({ column }) => <SortableHeader column={column} label="Rank" />,
        cell: ({ row }) => (
          <div className="space-y-1">
            <span className="tabular-nums">{row.original.rank}</span>
            {row.original.topStep !== null ? (
              <Badge variant="info">Top step {row.original.topStep}</Badge>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: "title",
        header: ({ column }) => (
          <SortableHeader column={column} label="Action" />
        ),
        cell: ({ row }) => {
          const action = row.original;
          return (
            <div className="space-y-1">
              <Button
                variant="link"
                size="xs"
                className="h-auto px-0 text-left font-medium"
                data-ph-mask
                onClick={(event) => {
                  event.stopPropagation();
                  onSearchChange({ actionId: action.actionId });
                }}
              >
                {action.title}
              </Button>
              <p className="text-sm text-muted-foreground" data-ph-mask>
                {action.reason}
              </p>
              <div className="flex flex-wrap items-center gap-1">
                <Badge variant="outline">{TYPE_LABELS[action.type]}</Badge>
                <Badge variant="secondary">
                  {ANALYSIS_OUTCOME_LABELS[action.outcome]}
                </Badge>
                {action.smallSample ? (
                  <Badge variant="outline">Small sample</Badge>
                ) : null}
                {action.returnReason ? (
                  <Badge variant="info">
                    Returned: {RETURN_LABELS[action.returnReason]}
                  </Badge>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        id: "opportunity",
        accessorFn: (action) => OPPORTUNITY_LEVELS.indexOf(action.opportunity),
        header: ({ column }) => (
          <SortableHeader column={column} label="Opportunity" />
        ),
        cell: ({ row }) => OPPORTUNITY_LABELS[row.original.opportunity],
      },
      {
        id: "effort",
        accessorFn: (action) => EFFORT_LEVELS.indexOf(action.effort),
        header: ({ column }) => (
          <SortableHeader column={column} label="Effort" />
        ),
        cell: ({ row }) => EFFORT_LABELS[row.original.effort],
      },
      {
        accessorKey: "score",
        header: ({ column }) => (
          <SortableHeader column={column} label="Score" />
        ),
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.score}</span>
        ),
      },
      {
        id: "status",
        accessorFn: (action) => STATUS_LABELS[action.status],
        header: ({ column }) => (
          <SortableHeader column={column} label="Status" />
        ),
        cell: ({ row }) => (
          <Badge variant="secondary">
            {STATUS_LABELS[row.original.status]}
          </Badge>
        ),
      },
    ],
    [onSearchChange],
  );

  const table = useDataTable({
    data: rows,
    columns,
    withSorting: true,
    withExpanded: true,
    getRowId: (action) => action.actionId,
    initialState: { sorting: [{ id: "rank", desc: false }] },
  });

  const isFiltered = Boolean(query || type);
  const clearFilters = () => {
    setQuery("");
    onSearchChange({ q: undefined, type: undefined });
  };

  const onExport = (format: "csv") =>
    // Every filtered row, in the order shown.
    exportRows({
      format,
      feature: "growth_analysis_actions",
      filename: "analysis-actions",
      headers: [
        "Rank",
        "Top step",
        "Title",
        "Type",
        "Status",
        "Outcome",
        "Return reason",
        "Opportunity",
        "Effort",
        "Score",
        "Small sample",
        "Text",
        "Reason",
      ],
      rows: table
        .getRowModel()
        .rows.map(({ original: a }) => [
          a.rank,
          a.topStep,
          a.title,
          TYPE_LABELS[a.type],
          STATUS_LABELS[a.status],
          ANALYSIS_OUTCOME_LABELS[a.outcome],
          a.returnReason ? RETURN_LABELS[a.returnReason] : null,
          OPPORTUNITY_LABELS[a.opportunity],
          EFFORT_LABELS[a.effort],
          a.score,
          a.smallSample ? "Yes" : "No",
          ANALYSIS_TEXT_SOURCE_LABELS[a.textSource],
          a.reason,
        ]),
    });

  return (
    <DataTable
      table={table}
      isFiltered={isFiltered}
      onClearFilters={clearFilters}
      onRowClick={(row) => row.toggleExpanded()}
      renderExpandedRow={(row) => (
        <ActionWhy projectId={projectId} actionId={row.original.actionId} />
      )}
      empty={{ title: "No actions to propose" }}
      toolbar={
        <DataTableToolbar
          actions={<ExportMenu actions={["csv"]} onExport={onExport} />}
        >
          <Input
            aria-label="Search proposals"
            placeholder="Search proposals"
            className="w-56"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              onSearchChange({ q: event.target.value || undefined });
            }}
          />
          <FilterSelect
            label="All types"
            value={type}
            options={TYPE_OPTIONS}
            onChange={(next) => onSearchChange({ type: next })}
          />
          {isFiltered ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </DataTableToolbar>
      }
    />
  );
}

type InputRow = GrowthAnalysisResult["inputs"][number];

const periodText = (input: InputRow) => {
  if (input.fromDate && input.toDate) {
    return `${formatDay(input.fromDate)} to ${formatDay(input.toDate)}`;
  }
  return input.toDate ? `Up to ${formatDay(input.toDate)}` : null;
};

export function AnalysisInputsTable({ inputs }: { inputs: InputRow[] }) {
  const columns = useMemo<ColumnDef<InputRow>[]>(
    () => [
      {
        accessorKey: "label",
        header: ({ column }) => (
          <SortableHeader column={column} label="Source" />
        ),
        cell: ({ row }) => (
          <span className="font-medium">{row.original.label}</span>
        ),
      },
      {
        id: "status",
        accessorFn: (input) => ANALYSIS_INPUT_STATUS_LABELS[input.status],
        header: ({ column }) => (
          <SortableHeader column={column} label="Status" />
        ),
        cell: ({ row }) => (
          <Badge
            variant={row.original.status === "failed" ? "warning" : "secondary"}
          >
            {ANALYSIS_INPUT_STATUS_LABELS[row.original.status]}
          </Badge>
        ),
      },
      {
        id: "rowCount",
        accessorFn: (input) => input.rowCount ?? undefined,
        header: ({ column }) => <SortableHeader column={column} label="Rows" />,
        // A missing count never reads as 0.
        sortUndefined: "last",
        cell: ({ row }) =>
          row.original.rowCount === null ? (
            <span className="text-muted-foreground">No data</span>
          ) : (
            <span className="tabular-nums">{row.original.rowCount}</span>
          ),
      },
      {
        id: "period",
        enableSorting: false,
        header: "Period",
        cell: ({ row }) =>
          periodText(row.original) ?? (
            <span className="text-muted-foreground">No date</span>
          ),
      },
      {
        accessorKey: "adds",
        enableSorting: false,
        header: "What it adds",
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.adds}</span>
        ),
      },
    ],
    [],
  );

  const table = useDataTable({
    data: inputs,
    columns,
    withSorting: true,
    getRowId: (input) => input.source,
  });

  const onExport = (format: "csv") =>
    exportRows({
      format,
      feature: "growth_analysis_inputs",
      filename: "analysis-inputs",
      headers: ["Source", "Status", "Rows", "From", "To", "What it adds"],
      rows: table
        .getRowModel()
        .rows.map(({ original: i }) => [
          i.label,
          ANALYSIS_INPUT_STATUS_LABELS[i.status],
          i.rowCount,
          i.fromDate,
          i.toDate,
          i.adds,
        ]),
    });

  return (
    <DataTable
      table={table}
      empty={{ title: "No data sources read" }}
      toolbar={
        <DataTableToolbar
          actions={<ExportMenu actions={["csv"]} onExport={onExport} />}
        />
      }
    />
  );
}
