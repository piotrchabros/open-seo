import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import type { SortingState } from "@tanstack/react-table";
import { toast } from "sonner";
import { ExportMenu } from "@/client/components/ExportMenu";
import { SegmentedToggle } from "@/client/components/SegmentedToggle";
import { SkeletonTableRows } from "@/client/components/SkeletonPresets";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { useDebouncedDraft } from "@/client/hooks/useDebouncedDraft";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import { getAiVisibilitySources } from "@/serverFunctions/ai-visibility";
import {
  AI_ENGINE_LABELS,
  type AiEngine,
  type AiTrackerState,
} from "@/shared/ai-visibility";
import {
  aiPageSourcesSchema,
  type AiPageSourcesInput,
} from "@/types/schemas/ai-visibility";
import { CitedPagesTable } from "./CitedPagesTable";
import { SourceMetricsAction } from "./SourceMetricsAction";
import { SourcesTable } from "./SourcesTable";
import { EngineFilter } from "./EngineFilter";
import { AiQueryError, aiVisibilityKey } from "./shared";

export function CitationsTab({
  projectId,
  state,
  runId,
  collecting,
}: {
  projectId: string;
  state: AiTrackerState;
  runId: string | undefined;
  collecting: boolean;
}) {
  const [groupBy, setGroupBy] = useState<"url" | "domain">("url");
  const [ownership, setOwnership] = useState<
    "all" | "own" | "competitor" | "other"
  >("all");
  const [selectedEngines, setSelectedEngines] = useState<AiEngine[] | null>(
    null,
  );
  const [brandCheck, setBrandCheck] = useState(false);
  const [period, setPeriod] = useState<SourcePeriod>("1m");
  const [exporting, setExporting] = useState(false);
  const queryClient = useQueryClient();
  const [cursor, setCursor] = useState<string | undefined>();
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "answers", desc: true },
  ]);
  const [searchDraft, setSearchDraft] = useDebouncedDraft(search, (next) => {
    setSearch(next);
    setCursor(undefined);
  });
  const sortInput = {
    search: search.trim() || undefined,
    sort: aiPageSourcesSchema.shape.sort.catch("answers").parse(sorting[0]?.id),
    order:
      sorting[0] && !sorting[0].desc ? ("asc" as const) : ("desc" as const),
  };
  const engines = selectedEngines ?? state.engines;
  const query = useQuery({
    queryKey: [
      ...aiVisibilityKey(projectId),
      "sources",
      period,
      groupBy,
      ownership,
      engines,
      sortInput,
      cursor,
    ],
    queryFn: () =>
      getAiVisibilitySources({
        data: {
          projectId,
          period,
          groupBy,
          branded: "all",
          ownership,
          engines,
          ...sortInput,
          cursor,
        },
      }),
    enabled: Boolean(runId),
  });
  const reset = () => setCursor(undefined);
  const handleExport = async (format: ExportFormat) => {
    setExporting(true);
    try {
      const data = await queryClient.fetchQuery({
        queryKey: [
          ...aiVisibilityKey(projectId),
          "sources-export",
          period,
          groupBy,
          ownership,
          engines,
          sortInput,
        ],
        queryFn: () =>
          getAiVisibilitySources({
            data: {
              projectId,
              period,
              groupBy,
              branded: "all",
              ownership,
              engines,
              ...sortInput,
              limit: 1000,
            },
          }),
        staleTime: 0,
      });
      const byDomain = groupBy === "domain";
      const showMetrics = data.rows.some(
        (row) =>
          row.domainRating !== undefined || row.monthlyVisits !== undefined,
      );
      await exportRows({
        format,
        feature: "ai_visibility_sources",
        headers: [
          byDomain ? "Domain" : "URL",
          "Domain",
          "Title",
          "Ownership",
          "Answers",
          "Prompts",
          ...engines.map((engine) => AI_ENGINE_LABELS[engine]),
          ...(showMetrics ? ["Visits (est.)", "DR"] : []),
        ],
        rows: data.rows.map((row) => [
          byDomain ? row.domain : (row.url ?? ""),
          row.domain,
          row.title ?? "",
          row.ownership,
          row.answerCount,
          row.promptCount,
          ...engines.map(
            (engine) =>
              row.engines.find((item) => item.engine === engine)?.answerCount ??
              0,
          ),
          ...(showMetrics
            ? [row.monthlyVisits ?? "", row.domainRating ?? ""]
            : []),
        ]),
        filename: `ai-visibility-sources-${groupBy}-${period}`,
      });
    } catch {
      toast.error("Could not export citations");
    } finally {
      setExporting(false);
    }
  };
  const viewToggle = (
    <SegmentedToggle
      showLabels
      items={[
        { value: "url", label: "Pages", icon: null },
        { value: "domain", label: "Domains", icon: null },
        { value: "brand", label: "Brand check", icon: null },
      ]}
      value={brandCheck ? "brand" : groupBy}
      onChange={(value) => {
        setBrandCheck(value === "brand");
        if (value !== "brand") setGroupBy(value);
        reset();
      }}
    />
  );
  if (runId && brandCheck) {
    return <CitedPagesTable projectId={projectId} viewToggle={viewToggle} />;
  }
  return (
    <>
      {runId && (
        <DataTableToolbar
          actions={
            <>
              {query.data?.rows.length ? (
                <SourceMetricsAction
                  projectId={projectId}
                  input={{
                    period,
                    groupBy,
                    branded: "all",
                    ownership,
                    engines,
                    ...sortInput,
                  }}
                />
              ) : null}
              <ExportMenu
                actions={["sheets", "csv"]}
                onExport={(format) => void handleExport(format)}
                busy={exporting}
              />
            </>
          }
        >
          <Input
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="Search URL or domain"
            aria-label="Search URL or domain"
            className="h-8 w-56"
          />
          <SegmentedToggle
            showLabels
            items={PERIOD_ITEMS}
            value={period}
            onChange={(value) => {
              setPeriod(value);
              reset();
            }}
          />
          {viewToggle}
          <Select
            items={OWNERSHIP_ITEMS}
            value={ownership}
            onValueChange={(value) => {
              const item = OWNERSHIP_ITEMS.find(
                (option) => option.value === value,
              );
              if (item) setOwnership(item.value);
              reset();
            }}
          >
            <SelectTrigger size="sm" aria-label="Filter source ownership">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OWNERSHIP_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {state.engines.length > 1 && (
            <EngineFilter
              label="Filter sources by engine"
              engines={state.engines}
              value={engines}
              onChange={(next) => {
                setSelectedEngines(next);
                reset();
              }}
            />
          )}
        </DataTableToolbar>
      )}
      {!runId ? (
        <p className="p-10 text-center text-sm text-muted-foreground">
          Run{" "}
          <Link
            to="/p/$projectId/ai-visibility"
            params={{ projectId }}
            className="text-foreground underline underline-offset-4"
          >
            prompt tracking
          </Link>{" "}
          to see which pages AI answers cite.
        </p>
      ) : query.isPending ? (
        <SkeletonTableRows rows={6} columns={5} className="p-4" />
      ) : query.isError ? (
        <AiQueryError
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
      ) : !query.data.rows.length ? (
        <p className="p-10 text-center text-sm text-muted-foreground">
          {collecting
            ? "Collecting answers. Cited pages appear here as answers arrive."
            : "No citations match these filters."}
        </p>
      ) : (
        <>
          <SourcesTable
            projectId={projectId}
            prompts={state.prompts}
            rows={query.data.rows}
            groupBy={groupBy}
            engines={state.engines}
            sorting={sorting}
            onSortingChange={(updater) => {
              setSorting(updater);
              reset();
            }}
          />
          {query.data.truncated && (
            <p className="p-3 text-center text-xs text-muted-foreground">
              Counts cover the newest runs of this period only.
            </p>
          )}
        </>
      )}
      {(cursor || query.data?.nextCursor) && (
        <div className="flex justify-end gap-2 border-t p-3 border-border">
          <Button
            variant="ghost"
            size="sm"
            disabled={!cursor}
            onClick={() => setCursor(undefined)}
          >
            First page
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!query.data?.nextCursor}
            onClick={() => setCursor(query.data?.nextCursor ?? undefined)}
          >
            Next page <ArrowRight />
          </Button>
        </div>
      )}
    </>
  );
}

type SourcePeriod = NonNullable<AiPageSourcesInput["period"]>;

const PERIOD_ITEMS: { value: SourcePeriod; icon: null; label: string }[] = [
  { value: "7d", icon: null, label: "7d" },
  { value: "14d", icon: null, label: "14d" },
  { value: "1m", icon: null, label: "1m" },
  { value: "3m", icon: null, label: "3m" },
  { value: "6m", icon: null, label: "6m" },
  { value: "1y", icon: null, label: "1y" },
  { value: "all", icon: null, label: "All" },
];

const OWNERSHIP_ITEMS = [
  { value: "all", label: "All ownership" },
  { value: "own", label: "Your domains" },
  { value: "competitor", label: "Competitor domains" },
  { value: "other", label: "Third-party domains" },
] as const;
