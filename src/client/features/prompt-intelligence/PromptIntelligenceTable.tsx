import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { RowSelectionState, SortingState } from "@tanstack/react-table";
import { Archive, ArchiveRestore, Layers, Trash2, X } from "lucide-react";
import { sort } from "remeda";
import { toast } from "sonner";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { ExportMenu } from "@/client/components/ExportMenu";
import {
  DataTable,
  useDataTable,
  useSelectionAnchor,
} from "@/client/components/table/DataTable";
import {
  DataTableTabs,
  DataTableToolbar,
} from "@/client/components/table/DataTableToolbar";
import {
  TableBulkActionBar,
  TableBulkActionButton,
} from "@/client/components/table/TableBulkActionBar";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { TabsTrigger } from "@/client/components/ui/tabs";
import { aiVisibilityKey } from "@/client/features/ai-visibility/shared";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { exportRows } from "@/client/lib/exportRows";
import {
  bulkPromptAction,
  overridePromptClassification,
} from "@/serverFunctions/promptIntelligence";
import {
  FIT_LABELS,
  FUNNEL_STAGE_LABELS,
  HEALTH_FACTOR_LABELS,
  HEALTH_LABELS,
  PRIORITY_LABELS,
  PROMPT_HEALTH,
  type FunnelStage,
  type PromptHealth,
  type PromptIntelligence,
} from "@/shared/prompt-intelligence";
import { groupByTopic, toRowData } from "./promptIntelligenceRows";
import {
  PRIORITIES,
  usePromptIntelligenceColumns,
} from "./usePromptIntelligenceColumns";

export type PromptIntelligenceFilters = {
  archived: boolean;
  tag?: string;
  priority?: number;
  health?: PromptHealth;
};

const ALL = "all";

function filterSelect(
  label: string,
  items: { value: string; label: string }[],
  value: string | undefined,
  onChange: (value: string | undefined) => void,
) {
  return (
    <Select
      items={items}
      value={value ?? ALL}
      onValueChange={(next) =>
        next && onChange(next === ALL ? undefined : next)
      }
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

export function PromptIntelligenceTable({
  projectId,
  data,
  isLoading,
  isRefreshing,
  filters,
  onFiltersChange,
  from,
  to,
  promptIds,
  onClearPromptIds,
}: {
  projectId: string;
  data: PromptIntelligence | undefined;
  isLoading: boolean;
  isRefreshing: boolean;
  filters: PromptIntelligenceFilters;
  onFiltersChange: (filters: PromptIntelligenceFilters) => void;
  from: string;
  to: string;
  promptIds?: string[];
  onClearPromptIds: () => void;
}) {
  const queryClient = useQueryClient();
  const anchorRef = useSelectionAnchor();
  const [search, setSearch] = useState("");
  const [grouped, setGrouped] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ratingsAvailable = data?.ratingsAvailable ?? false;

  const settle = () => {
    setSelection({});
    return queryClient.invalidateQueries({
      queryKey: aiVisibilityKey(projectId),
    });
  };
  const override = useMutation({
    mutationFn: (input: {
      promptId: string;
      priority?: number;
      funnelStage?: FunnelStage;
    }) => overridePromptClassification({ data: { projectId, ...input } }),
    onSuccess: () => {
      toast.success("Rating updated");
      return settle();
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
  });
  const bulk = useMutation({
    mutationFn: (input: {
      action: "archive" | "restore" | "delete";
      promptIds: string[];
    }) => bulkPromptAction({ data: { projectId, ...input } }),
    onSuccess: (_result, { action, promptIds: ids }) => {
      const verb = {
        archive: "Archived",
        restore: "Restored",
        delete: "Deleted",
      };
      toast.success(
        `${verb[action]} ${ids.length} ${ids.length === 1 ? "prompt" : "prompts"}`,
      );
      setConfirmDelete(false);
      return settle();
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
  });

  const topics = useMemo(() => {
    const names = new Set(data?.prompts.map((p) => p.topic));
    for (const topic of Object.keys(data?.funnel ?? {})) names.add(topic);
    return sort([...names], (a, b) => a.localeCompare(b));
  }, [data]);

  const prompts = useMemo(() => {
    const term = search.trim().toLowerCase();
    const only = promptIds ? new Set(promptIds) : null;
    return (data?.prompts ?? []).filter(
      (p) =>
        (!only || only.has(p.promptId)) &&
        (!term ||
          p.text.toLowerCase().includes(term) ||
          p.topic.toLowerCase().includes(term)),
    );
  }, [data, search, promptIds]);
  const tableData = useMemo(() => {
    const rows = prompts.map(toRowData);
    return grouped ? groupByTopic(rows) : rows;
  }, [prompts, grouped]);

  const columns = usePromptIntelligenceColumns({
    anchorRef,
    ratingsAvailable,
    pending: override.isPending,
    onOverride: override.mutate,
  });

  const table = useDataTable({
    data: tableData,
    columns,
    state: { sorting, rowSelection: selection, expanded: true },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    getRowId: (row) => row.id,
    getSubRows: (row) => row.subRows,
    enableRowSelection: (row) => row.original.prompt != null,
    withSorting: true,
    withExpanded: true,
  });

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const isFiltered =
    search !== "" ||
    filters.tag != null ||
    filters.priority != null ||
    filters.health != null ||
    promptIds != null;

  const runBulk = (action: "archive" | "restore" | "delete") =>
    bulk.mutate({ action, promptIds: selectedIds });

  const exportAs = (format: "sheets" | "csv") =>
    exportRows({
      format,
      feature: "prompt_intelligence",
      filename: `prompt-intelligence-${from}-${to}`,
      headers: [
        "Prompt",
        "Topic",
        "Priority",
        "Funnel stage",
        "Health",
        "Health factor",
        "Fit",
        "Visibility %",
        "Citations",
        "Avg position",
      ],
      rows: prompts.map((p) => {
        const c = p.classification;
        return [
          p.text,
          p.topic,
          p.priority == null
            ? null
            : (PRIORITY_LABELS[p.priority] ?? p.priority),
          p.funnelStage ? FUNNEL_STAGE_LABELS[p.funnelStage] : null,
          c ? HEALTH_LABELS[c.health] : null,
          c?.healthFactor ? HEALTH_FACTOR_LABELS[c.healthFactor] : null,
          c ? FIT_LABELS[c.fit] : null,
          p.visibility,
          p.citations,
          p.avgPosition,
        ];
      }),
    });

  const tagItems = [
    { value: ALL, label: "All topics" },
    ...topics.map((topic) => ({ value: topic, label: topic })),
  ];
  const priorityItems = [
    { value: ALL, label: "Any priority" },
    ...PRIORITIES.map((p) => ({
      value: String(p),
      label: PRIORITY_LABELS[p] ?? String(p),
    })),
  ];
  const healthItems = [
    { value: ALL, label: "Any health" },
    ...PROMPT_HEALTH.map((h) => ({ value: h, label: HEALTH_LABELS[h] })),
  ];
  return (
    <>
      <DataTable
        table={table}
        isLoading={isLoading}
        isRefreshing={isRefreshing}
        isFiltered={isFiltered}
        onClearFilters={() => {
          setSearch("");
          onClearPromptIds();
          onFiltersChange({ archived: filters.archived });
        }}
        empty={{
          title: filters.archived ? "No archived prompts" : "No prompts yet",
          description: filters.archived
            ? "Archived prompts show up here until you restore or delete them."
            : "Add prompts in Prompt Tracking to rate them here.",
        }}
        toolbar={
          <>
            <DataTableTabs
              value={filters.archived ? "archive" : "monitored"}
              onValueChange={(value) => {
                setSelection({});
                onFiltersChange({ ...filters, archived: value === "archive" });
              }}
            >
              <TabsTrigger value="monitored">Monitored</TabsTrigger>
              <TabsTrigger value="archive">Archive</TabsTrigger>
            </DataTableTabs>
            <DataTableToolbar
              actions={
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-pressed={grouped}
                    onClick={() => setGrouped(!grouped)}
                  >
                    <Layers data-icon="inline-start" />
                    Group by topic
                  </Button>
                  <ExportMenu
                    actions={["sheets", "csv"]}
                    onExport={(format) => void exportAs(format)}
                  />
                </>
              }
            >
              <Input
                aria-label="Search prompts"
                className="h-7 w-64"
                placeholder="Search prompts or topics"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {filterSelect("Filter by topic", tagItems, filters.tag, (tag) =>
                onFiltersChange({ ...filters, tag }),
              )}
              {filterSelect(
                "Filter by priority",
                priorityItems,
                filters.priority == null ? undefined : String(filters.priority),
                (priority) =>
                  onFiltersChange({
                    ...filters,
                    priority: priority ? Number(priority) : undefined,
                  }),
              )}
              {filterSelect(
                "Filter by health",
                healthItems,
                filters.health,
                (health) =>
                  onFiltersChange({
                    ...filters,
                    health: PROMPT_HEALTH.find((h) => h === health),
                  }),
              )}
              {promptIds && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onClearPromptIds}
                >
                  {promptIds.length} selected{" "}
                  {promptIds.length === 1 ? "prompt" : "prompts"}
                  <X data-icon="inline-end" />
                </Button>
              )}
            </DataTableToolbar>
          </>
        }
      />
      <TableBulkActionBar
        selectedCount={selectedIds.length}
        onClear={() => setSelection({})}
        actions={
          filters.archived ? (
            <>
              <TableBulkActionButton
                icon={<ArchiveRestore />}
                disabled={bulk.isPending}
                onClick={() => runBulk("restore")}
              >
                Restore
              </TableBulkActionButton>
              <TableBulkActionButton
                variant="danger"
                icon={<Trash2 />}
                disabled={bulk.isPending}
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </TableBulkActionButton>
            </>
          ) : (
            <TableBulkActionButton
              icon={<Archive />}
              disabled={bulk.isPending}
              onClick={() => runBulk("archive")}
            >
              Archive
            </TableBulkActionButton>
          )
        }
      />
      {confirmDelete && (
        <ConfirmDialog
          destructive
          title={`Delete ${selectedIds.length} ${selectedIds.length === 1 ? "prompt" : "prompts"}?`}
          confirmLabel="Delete"
          pending={bulk.isPending}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => runBulk("delete")}
        >
          Their check history will be removed. This can&apos;t be undone.
        </ConfirmDialog>
      )}
    </>
  );
}
