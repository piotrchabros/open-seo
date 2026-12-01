import { useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { Map as MapIcon, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { EmptyState } from "@/client/components/EmptyState";
import { ExportMenu } from "@/client/components/ExportMenu";
import { QueryState } from "@/client/components/QueryState";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { stringNullsLast } from "@/client/components/table/nullSafeSort";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { exportRows } from "@/client/lib/exportRows";
import { AI_BOTS } from "@/shared/ai-bots";
import {
  removeTrafficSitemap,
  syncTrafficSitemap,
} from "@/serverFunctions/traffic";
import type { SitemapCoverageInput } from "@/types/schemas/traffic";
import {
  formatCount,
  formatDay,
  sitemapCoverageQueryOptions,
  trafficKey,
  trafficSetupQueryOptions,
  type SitemapCoverageData,
} from "./queries";
import { StatCard } from "./TrafficShell";

type Row = SitemapCoverageData["rows"][number];
type Status = NonNullable<SitemapCoverageInput["status"]>;
type Period = NonNullable<SitemapCoverageInput["period"]>;

const ALL = "all";
const STATUSES = ["recent", "stale", "never"] as const;
const PERIODS = ["7d", "30d", "90d", "all"] as const;
const STATUS_ITEMS = [
  { value: ALL, label: "All pages" },
  { value: "recent", label: "Recent" },
  { value: "stale", label: "Stale" },
  { value: "never", label: "Never visited" },
];
const PERIOD_ITEMS = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: ALL, label: "All time" },
];
const BOT_ITEMS = [
  { value: ALL, label: "All bots" },
  ...AI_BOTS.map((bot) => ({ value: bot.id, label: bot.name })),
];
const STATUS_BADGE = {
  recent: { label: "Recent", variant: "success" },
  stale: { label: "Stale", variant: "warning" },
  never: { label: "Never visited", variant: "outline" },
} as const;

const STATUS_RANK = { recent: 0, stale: 1, never: 2 } as const;

const botName = (id: string | null) =>
  id ? (AI_BOTS.find((bot) => bot.id === id)?.name ?? id) : "—";

const columnHelper = createColumnHelper<Row>();
const columns = [
  columnHelper.accessor("path", {
    header: ({ column }) => <SortableHeader column={column} label="Path" />,
    cell: ({ getValue }) => (
      <span className="block max-w-sm truncate text-xs">{getValue()}</span>
    ),
  }),
  columnHelper.accessor("source", { header: "Source" }),
  columnHelper.accessor("lastmod", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Last modified" />
    ),
    sortingFn: stringNullsLast,
    cell: ({ getValue }) => formatOptionalDay(getValue()),
  }),
  columnHelper.accessor("lastVisit", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Last visit" />
    ),
    sortingFn: stringNullsLast,
    cell: ({ getValue }) => formatOptionalDay(getValue()),
  }),
  columnHelper.accessor("lastBot", {
    header: "Last bot",
    cell: ({ getValue }) => botName(getValue()),
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <SortableHeader column={column} label="Status" />,
    sortingFn: (a, b) =>
      STATUS_RANK[a.original.status] - STATUS_RANK[b.original.status],
    cell: ({ getValue }) => {
      const badge = STATUS_BADGE[getValue()];
      return <Badge variant={badge.variant}>{badge.label}</Badge>;
    },
  }),
];

function formatOptionalDay(day: string | null) {
  return day ? formatDay(day.slice(0, 10)) : "—";
}

/** Shows which sitemap pages bots have visited, and how recently. */
export function SitemapCoverage({ projectId }: { projectId: string }) {
  const [status, setStatus] = useState<Status>();
  const [period, setPeriod] = useState<Period>("30d");
  const [bot, setBot] = useState<string>();
  const [q, setQ] = useState("");
  const [sitemapUrl, setSitemapUrl] = useState("");
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const queryClient = useQueryClient();
  const setup = useQuery(trafficSetupQueryOptions(projectId));
  const lastHitAt = setup.data?.connected ? setup.data.lastHitAt : null;

  const input: SitemapCoverageInput = {
    projectId,
    status,
    period,
    bot,
    q: q.trim() || undefined,
  };
  const query = useQuery({
    ...sitemapCoverageQueryOptions(input),
    placeholderData: keepPreviousData,
  });

  const sync = useMutation({
    mutationFn: () =>
      syncTrafficSitemap({
        data: { projectId, sitemapUrl: sitemapUrl.trim() || undefined },
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: trafficKey(projectId) });
      toast.success(`Synced ${formatCount(result.urls)} sitemap URLs`);
    },
    onError: (error) =>
      toast.error(getStandardErrorMessage(error, "Couldn't sync the sitemap.")),
  });
  const remove = useMutation({
    mutationFn: () => removeTrafficSitemap({ data: { projectId } }),
    onSuccess: () => {
      setConfirmingRemove(false);
      void queryClient.invalidateQueries({ queryKey: trafficKey(projectId) });
      toast.success("Sitemap removed");
    },
    onError: (error) =>
      toast.error(
        getStandardErrorMessage(error, "Couldn't remove the sitemap."),
      ),
  });

  const syncControls = (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        value={sitemapUrl}
        onChange={(event) => setSitemapUrl(event.target.value)}
        placeholder="Sitemap URL (optional)"
        aria-label="Sitemap URL"
        className="h-8 w-64"
      />
      <Button size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
        <RefreshCw data-icon="inline-start" />
        {sync.isPending ? "Syncing…" : "Sync sitemap"}
      </Button>
    </div>
  );

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">Sitemap coverage</h2>
      <QueryState query={query} errorFallback="Couldn't load sitemap coverage.">
        {(data) =>
          data.syncedAt === null ? (
            <EmptyState
              icon={MapIcon}
              title="No sitemap synced yet"
              description="Sync your sitemap to see which pages bots visit and which they miss. Leave the URL empty to find it automatically."
              action={syncControls}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  {data.sitemapUrl ?? "Auto-discovered sitemap"} · synced{" "}
                  {formatDay(data.syncedAt.slice(0, 10))}
                  {lastHitAt
                    ? ` · data until ${formatDay(lastHitAt.slice(0, 10))}`
                    : null}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {syncControls}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmingRemove(true)}
                  >
                    <Trash2 data-icon="inline-start" />
                    Remove
                  </Button>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-4">
                <StatCard
                  label="Pages"
                  value={formatCount(data.totals.total)}
                />
                <StatCard
                  label="Recent"
                  value={formatCount(data.totals.recent)}
                />
                <StatCard
                  label="Stale"
                  value={formatCount(data.totals.stale)}
                />
                <StatCard
                  label="Never"
                  value={formatCount(data.totals.never)}
                />
              </div>
              <CoverageTable
                rows={data.rows}
                filters={
                  <>
                    <FilterSelect
                      label="Status"
                      items={STATUS_ITEMS}
                      value={status ?? ALL}
                      onChange={(value) =>
                        setStatus(STATUSES.find((s) => s === value))
                      }
                    />
                    <FilterSelect
                      label="Period"
                      items={PERIOD_ITEMS}
                      value={period}
                      onChange={(value) => {
                        const next = PERIODS.find((p) => p === value);
                        if (next) setPeriod(next);
                      }}
                    />
                    <FilterSelect
                      label="Bot"
                      items={BOT_ITEMS}
                      value={bot ?? ALL}
                      onChange={(value) =>
                        setBot(value === ALL ? undefined : value)
                      }
                    />
                    <Input
                      value={q}
                      onChange={(event) => setQ(event.target.value)}
                      placeholder="Search paths"
                      aria-label="Search paths"
                      className="h-8 w-48"
                    />
                  </>
                }
              />
            </>
          )
        }
      </QueryState>
      {confirmingRemove ? (
        <ConfirmDialog
          title="Remove sitemap?"
          confirmLabel="Remove"
          destructive
          pending={remove.isPending}
          onConfirm={() => remove.mutate()}
          onClose={() => setConfirmingRemove(false)}
        >
          The synced URL list is deleted. Recorded bot visits are kept.
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

function FilterSelect({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => next && onChange(next)}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function CoverageTable({
  rows,
  filters,
}: {
  rows: Row[];
  filters: React.ReactNode;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.path,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return (
    <DataTable
      table={table}
      empty={{ title: "No sitemap URLs match these filters" }}
      toolbar={
        <DataTableToolbar
          actions={
            <ExportMenu
              actions={["csv"]}
              onExport={(format) =>
                void exportRows({
                  format,
                  feature: "ai-traffic",
                  headers: [
                    "Path",
                    "Source",
                    "Last modified",
                    "Last visit",
                    "Last bot",
                    "Status",
                  ],
                  rows: rows.map((r) => [
                    r.path,
                    r.source,
                    r.lastmod,
                    r.lastVisit,
                    botName(r.lastBot),
                    r.status,
                  ]),
                  filename: "sitemap-coverage",
                })
              }
            />
          }
        >
          {filters}
        </DataTableToolbar>
      }
    />
  );
}
