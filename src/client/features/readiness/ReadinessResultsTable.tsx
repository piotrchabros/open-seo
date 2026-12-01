import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { QueryState } from "@/client/components/QueryState";
import { ExportMenu } from "@/client/components/ExportMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Input } from "@/client/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/client/components/ui/sheet";
import { readinessAuditQueryOptions } from "@/client/features/readiness/queries";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import {
  READINESS_CHECKS,
  READINESS_CHECK_LABELS,
  type ReadinessCheck,
  type ReadinessOutcome,
  type ReadinessResultView,
} from "@/types/schemas/readiness";

const EXPORT_ACTIONS: ExportFormat[] = ["csv", "json", "sheets"];

const SCHEMA_PAGE_CHECKS = new Set<ReadinessCheck>([
  "howto",
  "organization",
  "breadcrumb",
  "faq",
]);

const OUTCOME_MARK: Record<
  ReadinessOutcome,
  { mark: string; label: string; className: string }
> = {
  pass: { mark: "✓", label: "Pass", className: "text-success" },
  fail: { mark: "✗", label: "Fail", className: "text-destructive" },
  na: {
    mark: "—",
    label: "Not applicable",
    className: "text-muted-foreground",
  },
};

const columnHelper = createColumnHelper<ReadinessResultView>();

function scoreText(row: ReadinessResultView) {
  if (row.passed === null || row.applicable === null) return "—";
  const pct = row.score === null ? "" : ` (${Math.round(row.score * 100)}%)`;
  return `${row.passed}/${row.applicable}${pct}`;
}

const columns = [
  columnHelper.accessor("url", {
    header: ({ column }) => <SortableHeader column={column} label="URL" />,
    cell: ({ row }) => (
      <span className="block max-w-xs truncate text-xs">
        {row.original.url}
      </span>
    ),
  }),
  ...READINESS_CHECKS.map((check) =>
    columnHelper.display({
      id: check,
      header: READINESS_CHECK_LABELS[check],
      meta: { cellClassName: "text-center" },
      cell: ({ row }) => <CheckCell row={row.original} check={check} />,
    }),
  ),
  columnHelper.accessor("readingAge", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Reading age" />
    ),
    cell: ({ getValue }) => getValue() ?? "—",
  }),
  columnHelper.accessor("questionRatio", {
    header: ({ column }) => (
      <SortableHeader
        column={column}
        label="Q/A style"
        helpText="Information only — doesn't affect the score"
      />
    ),
    cell: ({ getValue }) => {
      const ratio = getValue();
      return ratio === null ? "—" : `${ratio}%`;
    },
  }),
  columnHelper.accessor("score", {
    header: ({ column }) => <SortableHeader column={column} label="Score" />,
    cell: ({ row }) => scoreText(row.original),
  }),
];

/** Pass/fail/n-a mark; an unreachable row spans its check columns with one note. */
function CheckCell({
  row,
  check,
}: {
  row: ReadinessResultView;
  check: ReadinessCheck;
}) {
  if (row.status === "unreachable") {
    if (check !== READINESS_CHECKS[0]) return null;
    return (
      <span className="block text-left text-xs text-muted-foreground">
        Could not be checked{row.error ? `: ${row.error}` : ""}
      </span>
    );
  }
  const outcome = row.checks[check];
  if (!outcome) return <span className="text-muted-foreground">…</span>;
  const { mark, label, className } = OUTCOME_MARK[outcome];
  return (
    <span
      role="img"
      aria-label={`${READINESS_CHECK_LABELS[check]}: ${label}`}
      className={className}
    >
      {mark}
    </span>
  );
}

function exportResults(results: ReadinessResultView[], format: ExportFormat) {
  const headers = [
    "URL",
    ...READINESS_CHECKS.map((check) => READINESS_CHECK_LABELS[check]),
    "Reading age",
    "Q/A %",
    "Passed",
    "Applicable",
    "Score %",
    "Status",
    "Error",
  ];
  const rows = results.map((r) => [
    r.url,
    ...READINESS_CHECKS.map((check) => r.checks[check] ?? ""),
    r.readingAge,
    r.questionRatio,
    r.passed,
    r.applicable,
    r.score === null ? null : Math.round(r.score * 100),
    r.status,
    r.error,
  ]);
  return exportRows({
    format,
    feature: "ai-readiness",
    headers,
    rows,
    filename: "ai-readiness",
  });
}

export function ReadinessResultsTable({
  projectId,
  auditId,
}: {
  projectId: string;
  auditId: string;
}) {
  const query = useQuery(readinessAuditQueryOptions(projectId, auditId));
  return (
    <QueryState
      query={query}
      errorFallback="Failed to load AI readiness results"
    >
      {(detail) =>
        detail ? (
          <ResultsTable results={detail.results} projectId={projectId} />
        ) : (
          <p className="text-sm text-muted-foreground">Audit not found.</p>
        )
      }
    </QueryState>
  );
}

function ResultsTable({
  results,
  projectId,
}: {
  results: ReadinessResultView[];
  projectId: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const data = useMemo(
    () =>
      needle
        ? results.filter((r) => r.url.toLowerCase().includes(needle))
        : results,
    [results, needle],
  );
  const table = useDataTable({
    data,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  const opened = results.find((r) => r.id === openId) ?? null;

  return (
    <>
      <DataTable
        table={table}
        empty={{ title: "No URLs in this audit" }}
        isFiltered={needle !== ""}
        onClearFilters={() => setSearch("")}
        onRowClick={(row) => setOpenId(row.id)}
        activeRowId={openId ?? undefined}
        toolbar={
          <DataTableToolbar
            actions={
              <ExportMenu
                actions={EXPORT_ACTIONS}
                onExport={(format) => void exportResults(data, format)}
              />
            }
          >
            <h2 className="text-sm font-semibold">Results</h2>
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by URL"
              aria-label="Search results by URL"
              className="w-56"
            />
          </DataTableToolbar>
        }
      />
      <Sheet
        open={opened !== null}
        onOpenChange={(open) => {
          if (!open) setOpenId(null);
        }}
      >
        <SheetContent className="overflow-y-auto">
          {opened ? (
            <>
              <SheetHeader>
                <SheetTitle className="pr-8 break-words">
                  {opened.url}
                </SheetTitle>
                <SheetDescription>{scoreText(opened)}</SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-4">
                {opened.fixes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No fixes needed
                  </p>
                ) : (
                  <ul className="space-y-3 text-sm">
                    {opened.fixes.map((fix) => (
                      <li key={`${fix.check}:${fix.text}`}>
                        <p className="font-medium">
                          {READINESS_CHECK_LABELS[fix.check]}
                        </p>
                        <p className="text-muted-foreground">{fix.text}</p>
                        {SCHEMA_PAGE_CHECKS.has(fix.check) ? (
                          <Link
                            to="/p/$projectId/schema"
                            params={{ projectId }}
                            className="text-primary underline-offset-4 hover:underline"
                          >
                            Check this markup on the Schema page
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
