import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Checkbox } from "@/client/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/client/components/ui/collapsible";
import { Input } from "@/client/components/ui/input";
import { formatDay } from "@/client/features/growth-actions/labels";
import { INTENT_LABELS } from "@/client/features/keywords/components/IntentBadge";
import {
  MAX_TOPIC_KEYWORD_IDS,
  type TopicKeywordRow,
} from "@/types/schemas/contentPlan";
import { KeywordMoveDialog } from "./KeywordMoveDialog";
import {
  NO_DATA,
  SET_ASIDE_LABELS,
  SOURCE_LABELS,
  type TopicRow,
} from "./labels";

const PAGE_SIZE = 50;

const formatValue = (value: number | null) =>
  value === null
    ? NO_DATA
    : value.toLocaleString(undefined, { maximumFractionDigits: 1 });

function KeywordDetails({ keyword }: { keyword: TopicKeywordRow }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="break-words" data-ph-mask>
          {keyword.keyword}
        </span>
        {keyword.isMain ? <Badge variant="secondary">Main</Badge> : null}
        {keyword.setAsideReason ? (
          <Badge variant="outline">
            {SET_ASIDE_LABELS[keyword.setAsideReason]}
          </Badge>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Estimated volume: {formatValue(keyword.volume)}, difficulty:{" "}
        {formatValue(keyword.difficulty)}, intent:{" "}
        {keyword.intent === "unknown" ? NO_DATA : INTENT_LABELS[keyword.intent]}
        {keyword.volumeFetchedAt
          ? ` (fetched ${formatDay(keyword.volumeFetchedAt)})`
          : null}
      </p>
      <p className="text-xs text-muted-foreground">
        Search Console:{" "}
        {keyword.searchImpressions === null
          ? NO_DATA
          : `${formatValue(keyword.searchClicks)} clicks, ${formatValue(keyword.searchImpressions)} impressions, position ${formatValue(keyword.searchPosition)}`}
        {keyword.searchFrom && keyword.searchTo
          ? ` (${formatDay(keyword.searchFrom)} to ${formatDay(keyword.searchTo)})`
          : null}
      </p>
      <p className="text-xs text-muted-foreground" data-ph-mask>
        Sources:{" "}
        {keyword.sources
          .map(
            (source) =>
              `${SOURCE_LABELS[source.source]}${source.detail ? ` ${source.detail}` : ""}${source.source === "competitor" ? `, position ${formatValue(source.position)}` : ""}, ${formatDay(source.collectedAt)}`,
          )
          .join("; ") || NO_DATA}
      </p>
    </div>
  );
}

/** Keywords with their data. The checked ones can be moved together. */
export function KeywordPicker({
  projectId,
  keywords,
  topics,
  allowSetAside,
  moveLabel,
}: {
  projectId: string;
  keywords: TopicKeywordRow[];
  topics: TopicRow[];
  allowSetAside: boolean;
  moveLabel: string;
}) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  // A refetch can take a checked keyword out of the list.
  const selected = keywords.filter((k) => checked.has(k.id)).map((k) => k.id);
  const needle = filter.trim().toLowerCase();
  const matching = keywords.filter((k) =>
    k.keyword.toLowerCase().includes(needle),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant="outline"
          disabled={selected.length === 0}
          onClick={() => setMoving(true)}
        >
          {moveLabel}
        </Button>
        <span className="text-xs text-muted-foreground">
          {selected.length} selected, up to {MAX_TOPIC_KEYWORD_IDS} at a time
        </span>
        {keywords.length > PAGE_SIZE ? (
          <Input
            className="w-full"
            aria-label="Filter keywords"
            placeholder="Filter keywords"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            data-ph-mask
          />
        ) : null}
      </div>
      <ul className="space-y-3">
        {matching.slice(0, limit).map((keyword) => (
          <li key={keyword.id}>
            <label className="flex items-start gap-3">
              <Checkbox
                className="mt-0.5"
                checked={checked.has(keyword.id)}
                disabled={
                  !checked.has(keyword.id) &&
                  selected.length >= MAX_TOPIC_KEYWORD_IDS
                }
                onCheckedChange={(on) => {
                  const next = new Set(selected);
                  if (on) next.add(keyword.id);
                  else next.delete(keyword.id);
                  setChecked(next);
                }}
              />
              <KeywordDetails keyword={keyword} />
            </label>
          </li>
        ))}
      </ul>
      {matching.length > limit ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setLimit(limit + PAGE_SIZE)}
        >
          Show more ({matching.length - limit} left)
        </Button>
      ) : null}
      {moving ? (
        <KeywordMoveDialog
          projectId={projectId}
          keywordIds={selected}
          topics={topics}
          allowSetAside={allowSetAside}
          onClose={() => setMoving(false)}
          onDone={() => {
            setChecked(new Set());
            setMoving(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** Keywords kept out of every topic, each with the reason and a way back. */
export function SetAsideList({
  projectId,
  keywords,
  topics,
}: {
  projectId: string;
  keywords: TopicKeywordRow[];
  topics: TopicRow[];
}) {
  if (keywords.length === 0) return null;
  return (
    <Collapsible>
      <CollapsibleTrigger className="group inline-flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        <ChevronRight className="size-4 transition-transform group-data-panel-open:rotate-90" />
        Set-aside keywords ({keywords.length.toLocaleString()})
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-3">
        <KeywordPicker
          projectId={projectId}
          keywords={keywords}
          topics={topics}
          allowSetAside={false}
          moveLabel="Recover"
        />
      </CollapsibleContent>
    </Collapsible>
  );
}
