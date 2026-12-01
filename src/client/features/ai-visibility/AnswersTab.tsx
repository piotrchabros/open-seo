import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { SkeletonTableRows } from "@/client/components/SkeletonPresets";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { getAiVisibilityResults } from "@/serverFunctions/ai-visibility";
import {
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
const SENTIMENT_ITEMS = [
  { value: "any", label: "Any sentiment" },
  { value: "positive", label: "Positive" },
  { value: "neutral", label: "Neutral" },
  { value: "negative", label: "Negative" },
] as const;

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
  return (
    <>
      <DataTableToolbar>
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
      ) : !query.data.groups.length ? (
        <p className="p-10 text-center text-sm text-muted-foreground">
          {collecting
            ? "Collecting answers. They appear here as they arrive."
            : "No answers match these filters."}
        </p>
      ) : (
        <>
          {query.data.groups.map((group) => (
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
                <AnswerRow key={row.id} projectId={projectId} row={row} />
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
}: {
  projectId: string;
  row: AiObservationRow;
}) {
  const [expanded, setExpanded] = useState(false);
  const own = row.brands.find((item) => item.own);
  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-2 text-sm">
        <span className="w-40 shrink-0">
          <EngineLabel engine={row.engine} />
        </span>
        <AiMatchBadge value={Boolean(own?.mentioned)} />
        {own?.sentiment ? (
          <Badge variant="outline" className="capitalize">
            {own.sentiment}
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
