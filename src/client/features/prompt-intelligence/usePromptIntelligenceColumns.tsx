import { useMemo, type MutableRefObject, type ReactNode } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Pencil } from "lucide-react";
import { makeSelectionColumn } from "@/client/components/table/DataTable";
import { numericNullsLast } from "@/client/components/table/nullSafeSort";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import type { SelectionAnchor } from "@/client/components/table/tableSelection";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  FIT_LABELS,
  FUNNEL_STAGES,
  FUNNEL_STAGE_LABELS,
  HEALTH_FACTOR_LABELS,
  HEALTH_LABELS,
  PROMPT_HEALTH,
  PRIORITY_LABELS,
  type FunnelStage,
  type PromptIntelligenceRow,
} from "@/shared/prompt-intelligence";
import type { TableRowData } from "./promptIntelligenceRows";

export const PRIORITIES = [1, 2, 3, 4, 5];

type ClassificationOverride = {
  promptId: string;
  priority?: number;
  funnelStage?: FunnelStage;
};

const formatPercent = (value: number | null) =>
  value == null ? "—" : `${Math.round(value)}%`;
const formatPosition = (value: number | null) =>
  value == null ? "—" : value.toFixed(1);

function OverrideMenu({
  label,
  items,
  disabled,
}: {
  label: string;
  items: { value: string; label: string; apply: () => void }[];
  disabled: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            disabled={disabled}
          />
        }
      >
        <Pencil />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {items.map((item) => (
          <DropdownMenuItem key={item.value} onClick={item.apply}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Priority and funnel cells for a prompt with no value yet. */
function Unset({ ratingsAvailable }: { ratingsAvailable: boolean }) {
  return (
    <span className="text-muted-foreground">
      {ratingsAvailable ? "Awaiting rating" : "Not set"}
    </span>
  );
}

/** Muted summary of a topic's prompts; nothing when it has none. */
function TopicSummary({
  label,
  title,
}: {
  label: string | undefined;
  title: string;
}) {
  if (!label) return null;
  return (
    <span className="text-muted-foreground" title={title}>
      {label}
    </span>
  );
}

/**
 * AI-rated cells: unrated rows wait for the classification job, which never runs
 * without an AI key. Topic parent rows have no classification.
 */
function rated(
  row: TableRowData,
  ratingsAvailable: boolean,
  render: (prompt: PromptIntelligenceRow) => ReactNode,
) {
  if (!row.prompt) return null;
  if (!ratingsAvailable) {
    return <span className="text-muted-foreground">Needs AI key</span>;
  }
  return row.prompt.classification ? (
    render(row.prompt)
  ) : (
    <span className="text-muted-foreground">Awaiting rating</span>
  );
}

function sortable(
  id: "priority" | "health" | "visibility" | "citations" | "avgPosition",
  label: string,
  right: boolean,
) {
  return {
    id,
    accessorKey: id,
    sortingFn: numericNullsLast,
    header: ({
      column,
    }: {
      column: Parameters<typeof SortableHeader>[0]["column"];
    }) => (
      <SortableHeader
        column={column}
        label={label}
        align={right ? "right" : "left"}
      />
    ),
    meta: right
      ? { headerClassName: "text-right", cellClassName: "text-right" }
      : undefined,
  };
}

export function usePromptIntelligenceColumns({
  anchorRef,
  ratingsAvailable,
  pending,
  onOverride,
}: {
  anchorRef: MutableRefObject<SelectionAnchor | null>;
  ratingsAvailable: boolean;
  pending: boolean;
  onOverride: (input: ClassificationOverride) => void;
}) {
  return useMemo<ColumnDef<TableRowData>[]>(
    () => [
      makeSelectionColumn<TableRowData>(
        anchorRef,
        (row) => `Select ${row.original.text}`,
      ),
      {
        id: "text",
        header: "Prompt",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.prompt ? (
            <div className="min-w-56 whitespace-normal">
              <div>{row.original.text}</div>
              <div className="text-xs text-muted-foreground">
                {row.original.topic}
              </div>
            </div>
          ) : (
            <div className="font-medium">
              {row.original.text}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                ({row.original.subRows?.length})
              </span>
            </div>
          ),
      },
      {
        ...sortable("priority", "Priority", false),
        cell: ({ row }) => {
          const { prompt, priority } = row.original;
          if (!prompt) {
            return priority == null ? null : (
              <span className="text-muted-foreground">
                {priority.toFixed(1)}
              </span>
            );
          }
          return (
            <span className="inline-flex items-center gap-1.5">
              {prompt.priority == null ? (
                <Unset ratingsAvailable={ratingsAvailable} />
              ) : (
                PRIORITY_LABELS[prompt.priority]
              )}
              {prompt.prioritySource === "user" && (
                <Badge variant="outline">Set by you</Badge>
              )}
              <OverrideMenu
                label="Override priority"
                disabled={pending}
                items={PRIORITIES.map((value) => ({
                  value: String(value),
                  label: PRIORITY_LABELS[value] ?? String(value),
                  apply: () =>
                    onOverride({ promptId: prompt.promptId, priority: value }),
                }))}
              />
            </span>
          );
        },
      },
      {
        id: "funnel",
        header: "Funnel stage",
        enableSorting: false,
        cell: ({ row }) => {
          const { prompt, funnelStage } = row.original;
          if (!prompt) {
            return (
              <TopicSummary
                label={
                  funnelStage ? FUNNEL_STAGE_LABELS[funnelStage] : undefined
                }
                title="Most common in this topic"
              />
            );
          }
          return (
            <span className="inline-flex items-center gap-1.5">
              {prompt.funnelStage == null ? (
                <Unset ratingsAvailable={ratingsAvailable} />
              ) : (
                FUNNEL_STAGE_LABELS[prompt.funnelStage]
              )}
              {prompt.funnelSource === "user" && (
                <Badge variant="outline">Set by you</Badge>
              )}
              <OverrideMenu
                label="Override funnel stage"
                disabled={pending}
                items={FUNNEL_STAGES.map((stage) => ({
                  value: stage,
                  label: FUNNEL_STAGE_LABELS[stage],
                  apply: () =>
                    onOverride({
                      promptId: prompt.promptId,
                      funnelStage: stage,
                    }),
                }))}
              />
            </span>
          );
        },
      },
      {
        ...sortable("health", "Health", false),
        cell: ({ row }) => {
          const { prompt, health } = row.original;
          if (!prompt) {
            return (
              <TopicSummary
                label={
                  health == null
                    ? undefined
                    : HEALTH_LABELS[PROMPT_HEALTH[Math.round(health)] ?? "weak"]
                }
                title="Average of rated prompts"
              />
            );
          }
          return rated(
            row.original,
            ratingsAvailable,
            ({ classification: c }) =>
              c ? (
                <div>
                  <div>{HEALTH_LABELS[c.health]}</div>
                  {c.healthFactor && (
                    <div className="text-xs text-muted-foreground">
                      {HEALTH_FACTOR_LABELS[c.healthFactor]}
                    </div>
                  )}
                </div>
              ) : null,
          );
        },
      },
      {
        id: "fit",
        header: "Fit",
        enableSorting: false,
        cell: ({ row }) => {
          const { prompt, fit } = row.original;
          if (!prompt) {
            return (
              <TopicSummary
                label={fit ? FIT_LABELS[fit] : undefined}
                title="Most common in this topic"
              />
            );
          }
          return rated(
            row.original,
            ratingsAvailable,
            ({ classification: c }) => (c ? FIT_LABELS[c.fit] : null),
          );
        },
      },
      {
        ...sortable("visibility", "Visibility", true),
        cell: ({ row }) => formatPercent(row.original.visibility),
      },
      {
        ...sortable("citations", "Citations", true),
        cell: ({ row }) => row.original.citations,
      },
      {
        ...sortable("avgPosition", "Avg position", true),
        cell: ({ row }) => formatPosition(row.original.avgPosition),
      },
    ],
    [anchorRef, ratingsAvailable, pending, onOverride],
  );
}
