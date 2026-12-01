import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { EmptyState } from "@/client/components/EmptyState";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Input } from "@/client/components/ui/input";
import { EngineLabel } from "@/client/features/ai-visibility/EngineLabel";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import { AI_ENGINE_LABELS } from "@/shared/ai-visibility";
import type { BrandAnalysisStatementView } from "@/types/schemas/brandAnalysis";

const EXPORT_ACTIONS: ExportFormat[] = ["csv"];

const columnHelper = createColumnHelper<BrandAnalysisStatementView>();

function exportStatements(
  statements: BrandAnalysisStatementView[],
  format: ExportFormat,
) {
  return exportRows({
    format,
    feature: "brand-analysis-consistency",
    headers: ["Statement", "Engine", "Prompt", "Conflicts with", "Explanation"],
    rows: statements.map((s) => [
      s.statement,
      AI_ENGINE_LABELS[s.engine],
      s.prompt,
      s.conflictsWithLabel,
      s.explanation,
    ]),
    filename: "brand-analysis-consistency",
  });
}

/** AI statements about the brand that contradict its own facts. */
export function ConsistencyAuditList({
  projectId,
  statements,
  brandMentioned,
  consistencyAudited,
}: {
  projectId: string;
  statements: BrandAnalysisStatementView[];
  /** False when no answers mention the brand, so there is nothing to audit. */
  brandMentioned: boolean;
  /** False when the run skipped the audit; null for runs that did not record it. */
  consistencyAudited: boolean | null;
}) {
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = [
    columnHelper.accessor("statement", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Statement" />
      ),
      cell: ({ getValue }) => (
        <blockquote
          className="max-w-md border-l-2 pl-3 italic break-words"
          data-ph-mask
        >
          {getValue()}
        </blockquote>
      ),
    }),
    columnHelper.accessor("engine", {
      header: ({ column }) => <SortableHeader column={column} label="Engine" />,
      cell: ({ getValue }) => <EngineLabel engine={getValue()} />,
    }),
    columnHelper.accessor("prompt", {
      header: ({ column }) => <SortableHeader column={column} label="Answer" />,
      cell: ({ row, getValue }) => (
        <Link
          to="/p/$projectId/ai-visibility/prompts/$promptId"
          params={{ projectId, promptId: row.original.promptId }}
          className="font-medium underline-offset-4 hover:underline"
          data-ph-mask
        >
          {getValue()}
        </Link>
      ),
    }),
    columnHelper.accessor("conflictsWithLabel", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Conflicts with" />
      ),
    }),
    columnHelper.accessor("explanation", {
      header: "Why it conflicts",
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="block max-w-xs text-xs">{getValue()}</span>
      ),
    }),
  ];

  const needle = search.trim().toLowerCase();
  const rows = needle
    ? statements.filter((s) =>
        [s.statement, s.prompt, s.conflictsWithLabel, s.explanation].some(
          (value) => value.toLowerCase().includes(needle),
        ),
      )
    : statements;
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });

  if (statements.length === 0) {
    if (!brandMentioned)
      return (
        <EmptyState
          variant="plain"
          title="No mentions of your brand to audit"
          description="The consistency audit checks what AI engines say once tracking runs mention your brand."
        />
      );
    if (consistencyAudited === false)
      return (
        <EmptyState
          variant="plain"
          title="Consistency not audited"
          description="Credits ran out, or the project has no context or company profile to compare against. Add project context and run the analysis again."
        />
      );
    return (
      <EmptyState
        variant="plain"
        title="No contradictions found"
        description="Statements AI engines made about your brand match your project facts."
      />
    );
  }

  return (
    <DataTable
      table={table}
      empty={{ title: "No matching statements" }}
      isFiltered={needle !== ""}
      onClearFilters={() => setSearch("")}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={EXPORT_ACTIONS}
              onExport={(format) => void exportStatements(rows, format)}
            />
          }
        >
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search statements"
            aria-label="Search consistency audit statements"
            className="w-56"
          />
        </DataTableToolbar>
      }
    />
  );
}
