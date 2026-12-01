import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { sort as sortBy } from "remeda";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ExportMenu } from "@/client/components/ExportMenu";
import { SkeletonTableRows } from "@/client/components/SkeletonPresets";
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
import { exportRows } from "@/client/lib/exportRows";
import { getAiVisibilityResults } from "@/serverFunctions/ai-visibility";
import {
  AI_CITATION_QUALITY_LABELS,
  AI_ENGINE_LABELS,
  aiBrandLabel,
  type AiEngine,
  type AiObservationRow,
  type AiSentiment,
  type AiTrackerState,
} from "@/shared/ai-visibility";
import { AnswerContent } from "./AnswerContent";
import { EngineFilter } from "./EngineFilter";
import { EngineLabel } from "./EngineLabel";
import { PromptDateRange, PromptRange, promptPeriod } from "./PromptDateRange";
import { AiMatchBadge, AiQueryError, aiVisibilityKey } from "./shared";

const LIMIT = 300;
const SORT_ITEMS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "prompt", label: "Prompt A–Z" },
] as const;
type AnswerSort = (typeof SORT_ITEMS)[number]["value"];
const SENTIMENT_ITEMS = [
  { value: "any", label: "Any sentiment" },
  { value: "positive", label: "Positive" },
  { value: "neutral", label: "Neutral" },
  { value: "negative", label: "Negative" },
] as const;

/** The brand an answer row reports on: the chosen competitor, else your own. */
function focusBrand(row: AiObservationRow, brand: string) {
  return brand !== "any" && brand !== "own"
    ? row.brands.find((item) => item.domain === brand)
    : row.brands.find((item) => item.own);
}

export function AnswersTab({
  projectId,
  state,
  collecting,
}: {
  projectId: string;
  state: AiTrackerState;
  collecting: boolean;
}) {
  const [period, setPeriod] = useState(() => promptPeriod());
  const [selectedEngines, setSelectedEngines] = useState<AiEngine[] | null>(
    null,
  );
  const [brand, setBrand] = useState("any");
  const [sentiment, setSentiment] = useState<"any" | AiSentiment>("any");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<AnswerSort>("newest");
  const engines = selectedEngines ?? state.engines;
  // "All" sends the tracker's real window so the server can bound its scan.
  const all = period.preset === PromptRange.All;
  const from = all
    ? (state.tracker?.createdAt.slice(0, 10) ?? "1970-01-01")
    : period.start || undefined;
  const to = all
    ? new Date().toISOString().slice(0, 10)
    : period.end || undefined;
  const brandItems = [
    { value: "any", label: "All brands" },
    { value: "own", label: "Your brand" },
    ...state.brands
      .filter((item) => !item.own)
      .map((item) => ({ value: item.domain, label: aiBrandLabel(item) })),
  ];
  const query = useQuery({
    queryKey: [
      ...aiVisibilityKey(projectId),
      "results",
      "answers",
      from,
      to,
      engines,
      brand,
      sentiment,
    ],
    queryFn: () =>
      getAiVisibilityResults({
        data: {
          projectId,
          from,
          to,
          engines,
          brand,
          sentiment: sentiment === "any" ? undefined : sentiment,
          branded: "neutral",
          limit: LIMIT,
        },
      }),
  });
  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const matched = (query.data?.groups ?? []).filter(
      (group) =>
        !needle ||
        group.prompt.toLowerCase().includes(needle) ||
        group.rows.some((row) => row.topic.toLowerCase().includes(needle)),
    );
    if (sort === "oldest") {
      return sortBy(matched, (a, b) => a.date.localeCompare(b.date));
    }
    if (sort === "prompt") {
      return sortBy(matched, (a, b) => a.prompt.localeCompare(b.prompt));
    }
    return matched;
  }, [query.data, search, sort]);
  const exportAnswers = (format: "csv") =>
    exportRows({
      format,
      feature: "ai_visibility_answers",
      filename: `ai-visibility-answers-${from ?? "all"}-${to ?? ""}`,
      headers: [
        "Date",
        "Prompt",
        "Topic",
        "Engine",
        "Brand",
        "Mentioned",
        "Sentiment",
        "Citation quality",
        "Citations",
      ],
      rows: groups.flatMap((group) =>
        group.rows.map((row) => {
          const focus = focusBrand(row, brand);
          return [
            group.date,
            group.prompt,
            row.topic,
            AI_ENGINE_LABELS[row.engine],
            focus ? aiBrandLabel(focus) : "",
            focus?.mentioned ? "Yes" : "No",
            focus?.sentiment ?? "",
            focus?.citationQuality
              ? AI_CITATION_QUALITY_LABELS[focus.citationQuality]
              : "",
            row.citationCount,
          ];
        }),
      ),
    });
  return (
    <>
      <DataTableToolbar
        actions={
          <ExportMenu
            actions={["csv"]}
            disabled={!groups.length}
            onExport={(format) => void exportAnswers(format)}
          />
        }
      >
        <Input
          aria-label="Search answers"
          className="h-7 w-64"
          placeholder="Search prompts"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <PromptDateRange value={period} onChange={setPeriod} />
        {state.engines.length > 1 && (
          <EngineFilter
            label="Filter answers by engine"
            engines={state.engines}
            value={engines}
            onChange={setSelectedEngines}
          />
        )}
        <Select
          items={brandItems}
          value={brand}
          onValueChange={(value) => value && setBrand(value)}
        >
          <SelectTrigger size="sm" aria-label="Filter answers by brand">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {brandItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          items={SENTIMENT_ITEMS}
          value={sentiment}
          onValueChange={(value) => {
            const item = SENTIMENT_ITEMS.find(
              (option) => option.value === value,
            );
            if (item) setSentiment(item.value);
          }}
        >
          <SelectTrigger size="sm" aria-label="Filter answers by sentiment">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SENTIMENT_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          items={SORT_ITEMS}
          value={sort}
          onValueChange={(value) => {
            const item = SORT_ITEMS.find((option) => option.value === value);
            if (item) setSort(item.value);
          }}
        >
          <SelectTrigger size="sm" aria-label="Sort answers">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORT_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </DataTableToolbar>
      {query.isPending ? (
        <SkeletonTableRows rows={6} columns={4} className="p-4" />
      ) : query.isError ? (
        <AiQueryError
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
      ) : !groups.length ? (
        <p className="p-10 text-center text-sm text-muted-foreground">
          {collecting && !query.data.groups.length
            ? "Collecting answers. They appear here as they arrive."
            : "No answers match these filters."}
        </p>
      ) : (
        <>
          {groups.map((group) => (
            <section
              key={`${group.date}-${group.promptId}`}
              className="border-b border-border"
            >
              <h3 className="bg-muted/30 px-4 py-2 text-sm font-medium">
                {group.date} ·{" "}
                <Link
                  to="/p/$projectId/ai-visibility/prompts/$promptId"
                  params={{ projectId, promptId: group.promptId }}
                  className="underline-offset-4 hover:underline"
                  data-ph-mask
                >
                  {group.prompt}
                </Link>
              </h3>
              {group.rows.map((row) => (
                <AnswerRow
                  key={row.id}
                  projectId={projectId}
                  row={row}
                  brand={brand}
                />
              ))}
            </section>
          ))}
          {query.data.truncated && (
            <p className="p-3 text-center text-xs text-muted-foreground">
              Showing the newest{" "}
              {query.data.groups.reduce(
                (sum, group) => sum + group.rows.length,
                0,
              )}{" "}
              of {query.data.totalCount} answers. Narrow the filters to see the
              rest.
            </p>
          )}
        </>
      )}
    </>
  );
}

function AnswerRow({
  projectId,
  row,
  brand,
}: {
  projectId: string;
  row: AiObservationRow;
  brand: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const focus = focusBrand(row, brand);
  const quality =
    focus?.citationQuality && focus.citationQuality !== "none"
      ? focus.citationQuality
      : null;
  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-2 text-sm">
        <span className="w-40 shrink-0">
          <EngineLabel engine={row.engine} />
        </span>
        {focus && !focus.own && (
          <span className="text-xs text-muted-foreground">
            {aiBrandLabel(focus)}
          </span>
        )}
        <AiMatchBadge value={Boolean(focus?.mentioned)} />
        {focus?.cited &&
          (quality ? (
            <Badge variant="outline">
              {AI_CITATION_QUALITY_LABELS[quality]}
            </Badge>
          ) : (
            <AiMatchBadge value positive="Cited" />
          ))}
        {focus?.sentiment ? (
          <Badge variant="outline" className="capitalize">
            {focus.sentiment}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">Not assessed</span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
          aria-expanded={expanded}
          aria-label={`${expanded ? "Hide" : "Show"} answer`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </Button>
      </div>
      {expanded && (
        <AnswerContent projectId={projectId} observationId={row.id} />
      )}
    </div>
  );
}
