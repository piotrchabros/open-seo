import { useMemo, useState, type ReactNode } from "react";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { ExportMenu } from "@/client/components/ExportMenu";
import { GoogleConnectionCard } from "@/client/features/integrations/GoogleConnectionCard";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Input } from "@/client/components/ui/input";
import { exportRows } from "@/client/lib/exportRows";
import {
  formatCount,
  formatPercent,
  type TrafficOverviewData,
} from "./queries";
import { StatCard } from "./TrafficShell";

type Ga4Overview = Exclude<
  NonNullable<TrafficOverviewData["ga4"]>,
  { error: unknown }
>;

export function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function formatDuration(seconds: number) {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}m ${total % 60}s`;
}

export function AiReferralSection({
  projectId,
  ga4,
}: {
  projectId: string;
  ga4: TrafficOverviewData["ga4"];
}) {
  if (ga4 === null) {
    return (
      <GoogleConnectionCard provider="ga4" projectId={projectId} prominent />
    );
  }
  if ("error" in ga4) {
    return (
      <Panel title="AI referrals from Google Analytics">
        <p className="text-sm text-muted-foreground">
          Couldn't load Google Analytics data ({String(ga4.error)}). Check the
          connection in project settings.
        </p>
      </Panel>
    );
  }
  return <AiReferrals ga4={ga4} />;
}

function delta(current: number, previous: number | null) {
  if (previous === null || previous === 0) return undefined;
  const pct = Math.round(((current - previous) / previous) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}% vs previous period`;
}

function AiReferrals({ ga4 }: { ga4: Ga4Overview }) {
  const { totals } = ga4;
  const cards = [
    {
      label: "AI sessions",
      total: totals.sessions,
      format: formatCount,
    },
    {
      label: "Engaged sessions",
      total: totals.engagedSessions,
      format: formatCount,
    },
    {
      label: "Engagement rate",
      total: totals.engagementRate,
      format: formatPercent,
    },
    {
      label: "Avg session duration",
      total: totals.averageSessionDuration,
      format: formatDuration,
    },
    { label: "Key events", total: totals.keyEvents, format: formatCount },
  ];
  return (
    <section className="space-y-4">
      <h2 className="text-sm font-medium">
        AI referrals from Google Analytics
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map((card) => (
          <StatCard
            key={card.label}
            label={card.label}
            value={card.format(card.total.current)}
            note={delta(card.total.current, card.total.previous)}
          />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <SourcesTable sources={ga4.sources} />
        <LandingPagesTable pages={ga4.landingPages} />
      </div>
    </section>
  );
}

type Source = Ga4Overview["sources"][number];

const sourceHelper = createColumnHelper<Source>();
const sourceColumns = [
  sourceHelper.accessor("sourceMedium", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Source / medium" />
    ),
  }),
  sourceHelper.accessor("sessions", {
    header: ({ column }) => <SortableHeader column={column} label="Sessions" />,
    cell: ({ getValue }) => formatCount(getValue()),
  }),
  sourceHelper.accessor("keyEvents", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Key events" />
    ),
    cell: ({ getValue }) => formatCount(getValue()),
  }),
];

function exportSources(sources: Source[]) {
  return exportRows({
    format: "csv",
    feature: "ai-traffic",
    headers: ["Source / medium", "Sessions", "Engaged sessions", "Key events"],
    rows: sources.map((s) => [
      s.sourceMedium,
      s.sessions,
      s.engagedSessions,
      s.keyEvents,
    ]),
    filename: "ai-referral-sources",
  });
}

function SourcesTable({ sources }: { sources: Ga4Overview["sources"] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? sources.filter((s) => s.sourceMedium.toLowerCase().includes(needle))
      : sources;
  }, [sources, query]);
  const table = useDataTable({
    data: rows,
    columns: sourceColumns,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return (
    <Panel title="Referral sources">
      <DataTable
        table={table}
        empty={{ title: "No AI referral sessions in range" }}
        isFiltered={query.trim() !== ""}
        onClearFilters={() => setQuery("")}
        toolbar={
          <DataTableToolbar
            actions={
              <ExportMenu
                actions={["csv"]}
                onExport={() => void exportSources(rows)}
              />
            }
          >
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter by source"
              aria-label="Filter referral sources"
              className="h-8 w-40"
            />
          </DataTableToolbar>
        }
      />
    </Panel>
  );
}

type LandingPage = Ga4Overview["landingPages"][number];

const pageHelper = createColumnHelper<LandingPage>();
const pageColumns = [
  pageHelper.accessor("landingPage", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Landing page" />
    ),
    cell: ({ getValue }) => (
      <span className="block max-w-xs truncate font-mono text-xs">
        {getValue()}
      </span>
    ),
  }),
  pageHelper.accessor("sessions", {
    header: ({ column }) => <SortableHeader column={column} label="Sessions" />,
    cell: ({ getValue }) => formatCount(getValue()),
  }),
  pageHelper.accessor("engagementRate", {
    header: ({ column }) => (
      <SortableHeader column={column} label="Engagement" />
    ),
    cell: ({ getValue }) => formatPercent(getValue()),
  }),
];

function exportPages(pages: LandingPage[]) {
  return exportRows({
    format: "csv",
    feature: "ai-traffic",
    headers: [
      "Host",
      "Landing page",
      "Sessions",
      "Engagement rate",
      "Key events",
    ],
    rows: pages.map((p) => [
      p.hostName,
      p.landingPage,
      p.sessions,
      p.engagementRate,
      p.keyEvents,
    ]),
    filename: "ai-landing-pages",
  });
}

function LandingPagesTable({ pages }: { pages: Ga4Overview["landingPages"] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? pages.filter(
          (p) =>
            p.landingPage.toLowerCase().includes(needle) ||
            p.hostName.toLowerCase().includes(needle),
        )
      : pages;
  }, [pages, query]);
  const table = useDataTable({
    data: rows,
    columns: pageColumns,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  return (
    <Panel title="Top landing pages">
      <DataTable
        table={table}
        empty={{ title: "No AI landing pages in range" }}
        isFiltered={query.trim() !== ""}
        onClearFilters={() => setQuery("")}
        toolbar={
          <DataTableToolbar
            actions={
              <ExportMenu
                actions={["csv"]}
                onExport={() => void exportPages(rows)}
              />
            }
          >
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter by page"
              aria-label="Filter landing pages"
              className="h-8 w-40"
            />
          </DataTableToolbar>
        }
      />
    </Panel>
  );
}
