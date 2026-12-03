import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { ExportMenu } from "@/client/components/ExportMenu";
import { QueryError } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { TablePagination } from "@/client/components/table/TablePagination";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { FilterSelect } from "@/client/features/growth-actions/FilterSelect";
import { growthActionsQueryKey } from "@/client/features/growth-actions/queryKey";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { exportRows } from "@/client/lib/exportRows";
import {
  checkCitedPages,
  getCitedPages,
  setCitedPageClass,
} from "@/serverFunctions/growthActions";
import type { CitedPageCheckStatus } from "@/types/schemas/growthActions";
import {
  BRAND_OPTIONS,
  brandLabel,
  CHECK_LABELS,
  CHECK_OPTIONS,
  CLASS_OPTIONS,
  citedPageColumns,
  classChoice,
  type BrandChoice,
  type ClassChoice,
} from "./CitedPageColumns";

const PAGE_SIZE = 25;
const POLL_MS = 3000;

const citedPagesQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: [...growthActionsQueryKey(projectId), "citedPages"],
    queryFn: () => getCitedPages({ data: { projectId } }),
    refetchInterval: (query) => (query.state.data?.checking ? POLL_MS : false),
  });

export function CitedPagesTable({
  projectId,
  viewToggle,
}: {
  projectId: string;
  viewToggle: ReactNode;
}) {
  const queryClient = useQueryClient();
  const query = useQuery(citedPagesQueryOptions(projectId));
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState<ClassChoice>();
  const [checkFilter, setCheckFilter] = useState<CitedPageCheckStatus>();
  const [brandFilter, setBrandFilter] = useState<BrandChoice>();
  const checking = query.data?.checking ?? false;

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: growthActionsQueryKey(projectId),
    });

  // A finished check changes the pages and the actions built on them.
  const wasChecking = useRef(false);
  useEffect(() => {
    if (wasChecking.current && !checking) {
      void queryClient.invalidateQueries({
        queryKey: growthActionsQueryKey(projectId),
      });
    }
    wasChecking.current = checking;
  }, [checking, projectId, queryClient]);

  const check = useMutation({
    mutationFn: (citedPageIds?: string[]) =>
      checkCitedPages({ data: { projectId, citedPageIds } }),
    onSuccess: ({ started }) => {
      if (!started) {
        toast.info(
          "Nothing was started: a check is already running or no page is due.",
        );
      }
    },
    onError: (error) =>
      toast.error(getStandardErrorMessage(error, "Could not check the pages.")),
    onSettled: refresh,
  });
  const changeClass = useMutation({
    mutationFn: (input: { citedPageId: string; class: ClassChoice }) =>
      setCitedPageClass({ data: { projectId, ...input } }),
    onError: (error) =>
      toast.error(
        getStandardErrorMessage(error, "Could not change the class."),
      ),
    onSettled: refresh,
  });
  const { mutate: startCheck } = check;
  const { mutate: saveClass } = changeClass;
  const checkDisabled = checking || check.isPending;

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (query.data?.pages ?? []).filter(
      (row) =>
        (!classFilter || classChoice(row.class) === classFilter) &&
        (!checkFilter || row.checkStatus === checkFilter) &&
        (!brandFilter ||
          (row.checkStatus === "checked" &&
            row.brandPresent === (brandFilter === "present"))) &&
        (!needle ||
          `${row.url} ${row.title ?? ""} ${row.domain}`
            .toLowerCase()
            .includes(needle)),
    );
  }, [query.data, search, classFilter, checkFilter, brandFilter]);

  const columns = useMemo(
    () =>
      citedPageColumns({
        checkDisabled,
        onCheck: (id) => startCheck([id]),
        onClassChange: (citedPageId, next) =>
          saveClass({ citedPageId, class: next }),
      }),
    [checkDisabled, startCheck, saveClass],
  );

  const table = useDataTable({
    data: rows,
    columns,
    withSorting: true,
    withPagination: true,
    getRowId: (row) => row.id,
    initialState: {
      sorting: [{ id: "answers", desc: true }],
      pagination: { pageIndex: 0, pageSize: PAGE_SIZE },
    },
  });

  const isFiltered = Boolean(
    search || classFilter || checkFilter || brandFilter,
  );
  const clearFilters = () => {
    setSearch("");
    setClassFilter(undefined);
    setCheckFilter(undefined);
    setBrandFilter(undefined);
  };

  const onExport = (format: "csv") =>
    // Every filtered row, not the visible page.
    exportRows({
      format,
      feature: "ai_visibility_cited_pages",
      filename: "cited-pages",
      headers: [
        "URL",
        "Title",
        "Domain",
        "Class",
        "Check",
        "Check error",
        "Brand",
        "Competitors",
        "Answers",
        "Checked on",
      ],
      rows: table
        .getPrePaginationRowModel()
        .rows.map(({ original: r }) => [
          r.url,
          r.title ?? "",
          r.domain,
          CLASS_OPTIONS.find((o) => o.value === classChoice(r.class))?.label ??
            "",
          CHECK_LABELS[r.checkStatus],
          r.checkError ?? "",
          r.checkStatus === "checked" ? brandLabel(r) : "",
          r.competitors.map((c) => c.name).join("; "),
          r.answers,
          r.checkedAt ?? "",
        ]),
    });

  if (query.isError && !query.data) {
    return (
      <QueryError
        error={query.error}
        fallback="Could not load the cited pages."
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  }

  const total = table.getPrePaginationRowModel().rows.length;
  return (
    <>
      <p className="border-b px-4 py-2 text-xs text-muted-foreground border-border">
        Checking a page is free. It reads the page's text without rendering it,
        and looks for your brand and your competitors.
        {checking ? " Checking pages..." : ""}
      </p>
      <DataTable
        table={table}
        isLoading={query.isPending}
        isFiltered={isFiltered}
        onClearFilters={clearFilters}
        empty={{
          title: "No cited pages yet",
          description:
            "Pages that AI answers cite at least twice show up here once they are classified.",
        }}
        toolbar={
          <DataTableToolbar
            actions={
              <>
                <Button
                  size="sm"
                  disabled={checkDisabled}
                  onClick={() => startCheck(undefined)}
                >
                  {checking ? "Checking..." : "Check pages"}
                </Button>
                <ExportMenu actions={["csv"]} onExport={onExport} />
              </>
            }
          >
            <Input
              aria-label="Search cited pages"
              placeholder="Search cited pages"
              className="h-8 w-56"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {viewToggle}
            <FilterSelect
              label="All classes"
              value={classFilter}
              options={CLASS_OPTIONS}
              onChange={setClassFilter}
            />
            <FilterSelect
              label="All check states"
              value={checkFilter}
              options={CHECK_OPTIONS}
              onChange={setCheckFilter}
            />
            <FilterSelect
              label="Any brand result"
              value={brandFilter}
              options={BRAND_OPTIONS}
              onChange={setBrandFilter}
            />
            {isFiltered ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </DataTableToolbar>
        }
        footer={
          total > PAGE_SIZE ? (
            <TablePagination
              page={table.getState().pagination.pageIndex + 1}
              pageSize={PAGE_SIZE}
              totalCount={total}
              onPageChange={(page) => table.setPageIndex(page - 1)}
            />
          ) : undefined
        }
      />
    </>
  );
}
