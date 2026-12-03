import { useMemo, useState } from "react";
import { Button } from "@/client/components/ui/button";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { EmptyState } from "@/client/components/EmptyState";
import { Badge } from "@/client/components/ui/badge";
import { Input } from "@/client/components/ui/input";
import { useQuery } from "@tanstack/react-query";
import { groupBy, sortBy } from "remeda";
import { ExportMenu } from "@/client/components/ExportMenu";
import {
  EFFORT_LEVELS,
  GROWTH_ACTION_TYPES,
  OPPORTUNITY_LEVELS,
  type ActionsSearch,
} from "@/types/schemas/growthActions";
import { EvidenceList, RankFactors } from "./ActionEvidence";
import { exportActions } from "./exportActions";
import { FilterSelect } from "./FilterSelect";
import {
  EFFORT_LABELS,
  OPPORTUNITY_LABELS,
  RETURN_LABELS,
  TYPE_LABELS,
} from "./labels";
import {
  assignableMembersQueryOptions,
  useChangeActionStatus,
  type ActionList,
  type ActionRow,
} from "./queries";

const GROUP_LIMIT = 20;

const TYPE_OPTIONS = GROWTH_ACTION_TYPES.map((value) => ({
  value,
  label: TYPE_LABELS[value],
}));
const OPPORTUNITY_OPTIONS = OPPORTUNITY_LEVELS.map((value) => ({
  value,
  label: OPPORTUNITY_LABELS[value],
}));

type ReviewSort = "score" | "effort" | "detected" | "title";

const SORT_OPTIONS: { value: ReviewSort; label: string }[] = [
  { value: "score", label: "Highest score" },
  { value: "effort", label: "Smallest effort" },
  { value: "detected", label: "Newest detected" },
  { value: "title", label: "Title" },
];

// Unset sort keeps the server's order. Missing scores and dates go last.
function sortRows(rows: ActionRow[], sort: ReviewSort | undefined) {
  switch (sort) {
    case "score":
      return sortBy(rows, [(a) => a.score ?? -Infinity, "desc"]);
    case "effort":
      return sortBy(rows, (a) => EFFORT_LEVELS.indexOf(a.effort));
    case "detected":
      return sortBy(rows, [(a) => a.detectedAt ?? "", "desc"]);
    case "title":
      return sortBy(rows, (a) => a.title.toLowerCase());
    default:
      return rows;
  }
}

function ReviewItem({
  projectId,
  action,
  disabled,
  onChange,
  onOpen,
}: {
  projectId: string;
  action: ActionRow;
  disabled: boolean;
  onChange: (to: "open" | "dismissed") => void;
  onOpen: () => void;
}) {
  const [showWhy, setShowWhy] = useState(false);
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <button
            type="button"
            className="text-left text-sm font-medium hover:underline"
            data-ph-mask
            onClick={onOpen}
          >
            {action.title}
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{TYPE_LABELS[action.type]}</Badge>
            <Badge variant="secondary">
              {OPPORTUNITY_LABELS[action.opportunity]} opportunity
            </Badge>
            <Badge variant="outline">
              {EFFORT_LABELS[action.effort]} effort
            </Badge>
            {action.smallSample ? (
              <Badge variant="warning">Small sample</Badge>
            ) : null}
            {action.returnReason ? (
              <Badge variant="info">
                Returned: {RETURN_LABELS[action.returnReason]}
              </Badge>
            ) : null}
            {action.labels.map((label) => (
              <Badge key={label} variant="outline">
                {label}
              </Badge>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            disabled={disabled}
            onClick={() => onChange("open")}
          >
            Keep
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => onChange("dismissed")}
          >
            Dismiss
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground" data-ph-mask>
        {action.reason}
      </p>
      <Button
        variant="link"
        size="xs"
        className="h-auto px-0 text-muted-foreground hover:text-foreground"
        aria-expanded={showWhy}
        onClick={() => setShowWhy((current) => !current)}
      >
        {showWhy ? "Hide evidence" : "Show evidence"}
      </Button>
      {showWhy ? (
        <div className="space-y-3 rounded-md bg-muted/40 p-3">
          <RankFactors
            factors={action.factors}
            score={action.score}
            smallSample={action.smallSample}
          />
          <EvidenceList projectId={projectId} evidence={action.evidence} />
        </div>
      ) : null}
    </li>
  );
}

type Pending = { ids: string[]; to: "open" | "dismissed"; what: string };

export function ReviewList({
  projectId,
  list,
  search,
  onSearchChange,
}: {
  projectId: string;
  list: ActionList;
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
}) {
  const change = useChangeActionStatus(projectId);
  const [query, setQuery] = useState(search.q ?? "");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Pending | null>(null);
  const [sort, setSort] = useState<ReviewSort | undefined>();
  const members = useQuery(assignableMembersQueryOptions(projectId)).data;

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = list.actions.filter(
      (a) =>
        (!search.type || a.type === search.type) &&
        (!search.opportunity || a.opportunity === search.opportunity) &&
        (!needle ||
          `${a.title} ${a.reason} ${a.theme}`.toLowerCase().includes(needle)),
    );
    return sortRows(filtered, sort);
  }, [list.actions, query, search.type, search.opportunity, sort]);

  // Themes in the order the server ranked their first action.
  const groups = useMemo(
    () => Object.entries(groupBy(rows, (row) => row.theme)),
    [rows],
  );

  const isFiltered = Boolean(query || search.type || search.opportunity);
  const clearFilters = () => {
    setQuery("");
    onSearchChange({ q: undefined, type: undefined, opportunity: undefined });
  };

  const run = (ids: string[], to: "open" | "dismissed") =>
    change.mutate({ actionIds: ids, to });
  // Keeping is easy to undo and acts at once. Dismissing many asks first.
  const runMany = (
    items: ActionRow[],
    to: "open" | "dismissed",
    what: string,
  ) => {
    const ids = items.map((a) => a.id);
    if (to === "open") run(ids, to);
    else setPending({ ids, to, what });
  };

  const shownWhat = isFiltered
    ? `all ${rows.length} shown`
    : `all ${rows.length}`;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 w-56"
            placeholder="Search proposals"
            aria-label="Search proposals"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              onSearchChange({ q: event.target.value || undefined });
            }}
          />
          <FilterSelect
            label="All types"
            options={TYPE_OPTIONS}
            value={search.type}
            onChange={(type) => onSearchChange({ type })}
          />
          <FilterSelect
            label="Any opportunity"
            options={OPPORTUNITY_OPTIONS}
            value={search.opportunity}
            onChange={(opportunity) => onSearchChange({ opportunity })}
          />
          <FilterSelect
            label="Recommended order"
            options={SORT_OPTIONS}
            value={sort}
            onChange={setSort}
          />
          {isFiltered ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </div>
        <div className="flex gap-2">
          <ExportMenu
            actions={["csv"]}
            disabled={rows.length === 0}
            onExport={() =>
              // Every filtered row in displayed order, including collapsed ones.
              void exportActions(
                groups.flatMap(([, items]) => items),
                members,
              )
            }
          />
          {rows.length > 0 ? (
            <>
              <Button
                size="sm"
                disabled={change.isPending}
                onClick={() => runMany(rows, "open", shownWhat)}
              >
                Keep all {rows.length}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={change.isPending}
                onClick={() => runMany(rows, "dismissed", shownWhat)}
              >
                Dismiss all {rows.length}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          kind="filtered"
          title="Nothing matches"
          description="No proposed action matches these filters."
        />
      ) : null}

      {groups.map(([theme, items]) => {
        const isOpen = expanded.has(theme);
        const visible = isOpen ? items : items.slice(0, GROUP_LIMIT);
        return (
          <section
            key={theme}
            className="rounded-lg border border-border bg-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
              <h3 className="text-sm font-semibold" data-ph-mask>
                {theme}{" "}
                <span className="font-normal text-muted-foreground">
                  ({items.length})
                </span>
              </h3>
              <div className="flex gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={change.isPending}
                  onClick={() => runMany(items, "open", "")}
                >
                  Keep {items.length}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={change.isPending}
                  onClick={() =>
                    runMany(items, "dismissed", `${items.length} in "${theme}"`)
                  }
                >
                  Dismiss {items.length}
                </Button>
              </div>
            </div>
            <ul className="divide-y divide-border">
              {visible.map((action) => (
                <ReviewItem
                  key={action.id}
                  projectId={projectId}
                  action={action}
                  disabled={change.isPending}
                  onChange={(to) => run([action.id], to)}
                  onOpen={() => onSearchChange({ actionId: action.id })}
                />
              ))}
            </ul>
            {items.length > GROUP_LIMIT && !isOpen ? (
              <div className="border-t border-border px-4 py-2">
                <Button
                  variant="link"
                  size="xs"
                  className="h-auto px-0"
                  onClick={() => setExpanded(new Set([...expanded, theme]))}
                >
                  Show all {items.length}
                </Button>
              </div>
            ) : null}
          </section>
        );
      })}

      {pending ? (
        <ConfirmDialog
          title={`Dismiss ${pending.ids.length} actions?`}
          confirmLabel={`Dismiss ${pending.ids.length}`}
          destructive
          pending={change.isPending}
          onClose={() => setPending(null)}
          onConfirm={() =>
            change.mutate(
              { actionIds: pending.ids, to: pending.to },
              { onSettled: () => setPending(null) },
            )
          }
        >
          This dismisses {pending.what}. Dismissed actions can be reopened from
          Tasks with the Dismissed status filter.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
