import { useMemo, useState } from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ExportMenu } from "@/client/components/ExportMenu";
import { QueryError } from "@/client/components/QueryState";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { SeverityBadge } from "@/client/features/audit/shared";
import { exportRows } from "@/client/lib/exportRows";
import {
  getIssueDescriptor,
  ISSUE_SEVERITY_ORDER,
  type IssueSeverity,
} from "@/shared/audit-issues";
import {
  ACTION_LABELS,
  type ActionsSearch,
} from "@/types/schemas/growthActions";
import { FilterSelect } from "./FilterSelect";
import { formatDay, STATUS_LABELS } from "./labels";
import { growthIssuePagesQueryOptions, type IssueList } from "./queries";

type IssueRow = IssueList["issues"][number];

const SEVERITIES: IssueSeverity[] = ["critical", "warning", "info"];
const SEVERITY_OPTIONS = SEVERITIES.map((value) => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}));
const MAX_PAGES_SHOWN = 100;

const issueTitle = (issue: IssueRow) =>
  getIssueDescriptor(issue.issueType)?.title ?? issue.issueType;

function AffectedPages({
  projectId,
  issue,
}: {
  projectId: string;
  issue: IssueRow;
}) {
  const pages = useQuery(
    growthIssuePagesQueryOptions(projectId, issue.auditId, issue.issueType),
  );
  if (pages.isError) {
    return (
      <QueryError error={pages.error} fallback="Could not load the pages." />
    );
  }
  if (!pages.data) {
    return <p className="text-sm text-muted-foreground">Loading pages...</p>;
  }
  const { urls } = pages.data;
  return (
    <div className="space-y-2 py-1 text-sm">
      <ul className="space-y-1" data-ph-mask>
        {urls.slice(0, MAX_PAGES_SHOWN).map((url) => (
          <li key={url} className="truncate">
            <SafeExternalLink
              url={url}
              label={url}
              className="inline-flex items-center gap-1 hover:underline"
            />
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {urls.length > MAX_PAGES_SHOWN
          ? `Showing ${MAX_PAGES_SHOWN} of ${urls.length} pages. `
          : `${urls.length} ${urls.length === 1 ? "page" : "pages"}. `}
        <Link
          to="/p/$projectId/audit"
          params={{ projectId }}
          search={{ auditId: issue.auditId, tab: "pages" }}
          className="underline"
        >
          Open the full audit
        </Link>
      </p>
    </div>
  );
}

export function IssuesTable({
  projectId,
  data,
  search,
  onSearchChange,
}: {
  projectId: string;
  data: IssueList;
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
}) {
  // The box keeps its own text, so a URL update never moves the cursor.
  const [query, setQuery] = useState(search.q ?? "");
  const { severity, issueType } = search;

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.issues.filter(
      (issue) =>
        (!severity || issue.severity === severity) &&
        (!issueType || issue.issueType === issueType) &&
        (!needle ||
          `${issueTitle(issue)} ${issue.issueType} ${issue.host}`
            .toLowerCase()
            .includes(needle)),
    );
  }, [data.issues, query, severity, issueType]);

  const typeOptions = useMemo(
    () =>
      [...new Map(data.issues.map((i) => [i.issueType, i])).values()].map(
        (issue) => ({ value: issue.issueType, label: issueTitle(issue) }),
      ),
    [data.issues],
  );

  const columns = useMemo<ColumnDef<IssueRow>[]>(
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
        id: "issue",
        accessorFn: (issue) => ISSUE_SEVERITY_ORDER[issue.severity],
        header: ({ column }) => (
          <SortableHeader column={column} label="Issue" />
        ),
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={row.original.severity}>
              {row.original.severity}
            </SeverityBadge>
            <span className="font-medium">{issueTitle(row.original)}</span>
          </div>
        ),
      },
      {
        accessorKey: "host",
        header: ({ column }) => <SortableHeader column={column} label="Host" />,
        cell: ({ row }) => <span data-ph-mask>{row.original.host}</span>,
      },
      {
        accessorKey: "pages",
        header: ({ column }) => (
          <SortableHeader column={column} label="Pages" />
        ),
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.pages}</span>
        ),
      },
      {
        accessorKey: "auditDate",
        header: ({ column }) => (
          <SortableHeader column={column} label="Audit" />
        ),
        cell: ({ row }) => formatDay(row.original.auditDate),
      },
      {
        id: "action",
        accessorFn: (issue) => issue.actionStatus,
        header: "Action",
        cell: ({ row }) => {
          const issue = row.original;
          if (!issue.actionId) return null;
          return (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                onClick={(event) => {
                  event.stopPropagation();
                  onSearchChange({ actionId: issue.actionId ?? undefined });
                }}
              >
                {issue.actionStatus
                  ? STATUS_LABELS[issue.actionStatus]
                  : "Open"}
              </Button>
              {issue.stillDetected ? (
                <Badge variant="outline">{ACTION_LABELS.stillDetected}</Badge>
              ) : null}
            </div>
          );
        },
      },
    ],
    [onSearchChange],
  );

  const table = useDataTable({
    data: rows,
    columns,
    withSorting: true,
    withExpanded: true,
    withPagination: true,
    getRowId: (issue) => `${issue.auditId}:${issue.issueType}`,
    initialState: {
      pagination: { pageIndex: 0, pageSize: 25 },
    },
  });

  const isFiltered = Boolean(query || severity || issueType);
  const clearFilters = () => {
    setQuery("");
    onSearchChange({ q: undefined, severity: undefined, issueType: undefined });
  };

  const onExport = (format: "csv") =>
    // Every filtered row, not the visible page.
    exportRows({
      format,
      feature: "growth_issues",
      filename: "issues",
      headers: [
        "Issue",
        "Issue type",
        "Severity",
        "Host",
        "Affected pages",
        "Audit date",
        "Action status",
        "Still detected",
      ],
      rows: table
        .getPrePaginationRowModel()
        .rows.map(({ original: i }) => [
          issueTitle(i),
          i.issueType,
          i.severity,
          i.host,
          i.pages,
          i.auditDate,
          i.actionStatus ? STATUS_LABELS[i.actionStatus] : "",
          i.stillDetected ? "Yes" : "No",
        ]),
    });

  return (
    <DataTable
      table={table}
      isFiltered={isFiltered}
      onClearFilters={clearFilters}
      onRowClick={(row) => row.toggleExpanded()}
      renderExpandedRow={(row) => (
        <AffectedPages projectId={projectId} issue={row.original} />
      )}
      empty={
        data.audits.length > 0
          ? { title: "The latest audit found no problems" }
          : {
              title: "Run a site audit",
              description: "Audit findings show up here once a crawl finishes.",
              action: (
                <Button
                  size="sm"
                  nativeButton={false}
                  render={
                    <Link to="/p/$projectId/audit" params={{ projectId }} />
                  }
                >
                  Open site audit
                </Button>
              ),
            }
      }
      toolbar={
        <DataTableToolbar
          actions={<ExportMenu actions={["csv"]} onExport={onExport} />}
        >
          <Input
            aria-label="Search issues"
            placeholder="Search issues"
            className="w-56"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              onSearchChange({ q: event.target.value || undefined });
            }}
          />
          <FilterSelect
            label="All issue types"
            value={issueType}
            options={typeOptions}
            onChange={(next) => onSearchChange({ issueType: next })}
          />
          <FilterSelect
            label="All severities"
            value={severity}
            options={SEVERITY_OPTIONS}
            onChange={(next) => onSearchChange({ severity: next })}
          />
          {isFiltered ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </DataTableToolbar>
      }
      footer={
        table.getPrePaginationRowModel().rows.length > 25 ? (
          <TablePagination
            page={table.getState().pagination.pageIndex + 1}
            pageSize={25}
            totalCount={table.getPrePaginationRowModel().rows.length}
            onPageChange={(page) => table.setPageIndex(page - 1)}
          />
        ) : undefined
      }
    />
  );
}
