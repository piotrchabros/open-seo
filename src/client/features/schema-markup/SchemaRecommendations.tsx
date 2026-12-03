import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createColumnHelper, type SortingState } from "@tanstack/react-table";
import { Check, Code, Download, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { CopyButton } from "@/client/components/CopyButton";
import { ExportMenu } from "@/client/components/ExportMenu";
import { RowActionsMenu } from "@/client/components/RowActionsMenu";
import { DataTable, useDataTable } from "@/client/components/table/DataTable";
import { DataTableToolbar } from "@/client/components/table/DataTableToolbar";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { Input } from "@/client/components/ui/input";
import { growthActionsQueryKey } from "@/client/features/growth-actions/queryKey";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { downloadFile } from "@/client/lib/download";
import { exportRows, type ExportFormat } from "@/client/lib/exportRows";
import {
  dismissSchemaRecommendation,
  generateSchemaMarkup,
  markSchemaDeployed,
} from "@/serverFunctions/schema";
import {
  SCHEMA_REASON_TEXT,
  type SchemaRecommendationStage,
  type SchemaRecommendationView,
} from "@/types/schemas/schemaMarkup";
import { schemaQueryKey } from "./queries";

const MAX_PRIORITY = 5;
const EXPORT_ACTIONS: ExportFormat[] = ["csv", "json", "sheets"];

const STAGE_LABELS: Record<SchemaRecommendationStage, string> = {
  generate: "Generate",
  deploy: "Deploy",
  recheck: "Re-check",
  resolved: "Resolved",
  dismissed: "Dismissed",
};

const columnHelper = createColumnHelper<SchemaRecommendationView>();

function PriorityBars({ priority }: { priority: number }) {
  return (
    <span
      role="img"
      aria-label={`Priority ${priority} of ${MAX_PRIORITY}`}
      className="flex items-end gap-0.5"
    >
      {Array.from({ length: MAX_PRIORITY }, (_, i) => (
        <span
          key={i}
          className={`w-1 rounded-sm ${i < priority ? "bg-primary" : "bg-muted"}`}
          style={{ height: 6 + i * 2 }}
        />
      ))}
    </span>
  );
}

function schemaFilename(rec: SchemaRecommendationView) {
  return `${rec.schemaType.toLowerCase()}-${rec.domain}.html`;
}

function exportRecommendations(
  recs: SchemaRecommendationView[],
  format: ExportFormat,
) {
  return exportRows({
    format,
    feature: "schema-recommendations",
    headers: [
      "Type",
      "Site",
      "Page",
      "Scope",
      "Stage",
      "Priority",
      "Reason",
      "Created",
      "Updated",
    ],
    rows: recs.map((r) => [
      r.schemaType,
      r.domain,
      r.pageUrl,
      r.scope,
      STAGE_LABELS[r.stage],
      r.priority,
      SCHEMA_REASON_TEXT[r.reasonKey],
      r.createdAt,
      r.updatedAt,
    ]),
    filename: "schema-recommendations",
  });
}

export function SchemaRecommendations({
  projectId,
  recommendations,
}: {
  projectId: string;
  recommendations: SchemaRecommendationView[];
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [viewingId, setViewingId] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: growthActionsQueryKey(projectId),
    });
    return queryClient.invalidateQueries({
      queryKey: schemaQueryKey(projectId),
    });
  };

  const generateMutation = useMutation({
    mutationFn: (recommendationId: string) =>
      generateSchemaMarkup({ data: { projectId, recommendationId } }),
    onSuccess: async (_result, recommendationId) => {
      await refresh();
      setViewingId(recommendationId);
    },
    onError: (error) =>
      toast.error(
        getStandardErrorMessage(error, "Could not generate the markup."),
      ),
  });

  const deployedMutation = useMutation({
    mutationFn: (recommendationId: string) =>
      markSchemaDeployed({ data: { projectId, recommendationId } }),
    onSuccess: async () => {
      await refresh();
      toast.success("Re-check started");
    },
    onError: (error) =>
      toast.error(
        getStandardErrorMessage(error, "Could not start the re-check."),
      ),
  });

  const dismissMutation = useMutation({
    mutationFn: (recommendationId: string) =>
      dismissSchemaRecommendation({ data: { projectId, recommendationId } }),
    onSuccess: refresh,
    onError: (error) =>
      toast.error(
        getStandardErrorMessage(error, "Could not dismiss the recommendation."),
      ),
  });

  const pending =
    generateMutation.isPending ||
    deployedMutation.isPending ||
    dismissMutation.isPending;

  const columns = [
    columnHelper.accessor("schemaType", {
      header: ({ column }) => <SortableHeader column={column} label="Type" />,
      cell: ({ getValue }) => <Badge variant="outline">{getValue()}</Badge>,
    }),
    columnHelper.accessor("reasonKey", {
      header: "Why now",
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="block max-w-sm text-xs text-muted-foreground">
          {SCHEMA_REASON_TEXT[getValue()]}
        </span>
      ),
    }),
    columnHelper.accessor((rec) => rec.pageUrl ?? rec.domain, {
      id: "target",
      header: ({ column }) => (
        <SortableHeader column={column} label="Site / page" />
      ),
      cell: ({ row }) => (
        <span className="block max-w-xs truncate text-xs">
          {row.original.scope === "site"
            ? `Whole site · ${row.original.domain}`
            : row.original.pageUrl}
        </span>
      ),
    }),
    columnHelper.accessor("priority", {
      header: ({ column }) => (
        <SortableHeader column={column} label="Priority" />
      ),
      cell: ({ getValue }) => <PriorityBars priority={getValue()} />,
    }),
    columnHelper.accessor("stage", {
      header: ({ column }) => <SortableHeader column={column} label="Stage" />,
      cell: ({ getValue }) => STAGE_LABELS[getValue()],
    }),
    columnHelper.display({
      id: "actions",
      header: "",
      cell: ({ row }) => {
        const rec = row.original;
        const label = `Actions for ${rec.schemaType} on ${rec.pageUrl ?? rec.domain}`;
        const open = rec.stage !== "resolved" && rec.stage !== "dismissed";
        return (
          <div className="flex items-center justify-end gap-1">
            {rec.stage === "generate" && (
              <Button
                size="xs"
                disabled={pending}
                onClick={() => generateMutation.mutate(rec.id)}
              >
                <Sparkles data-icon="inline-start" />
                Generate
              </Button>
            )}
            {rec.stage === "deploy" && (
              <Button
                size="xs"
                disabled={pending}
                onClick={() => deployedMutation.mutate(rec.id)}
              >
                <Check data-icon="inline-start" />
                Mark deployed
              </Button>
            )}
            {open && (
              <RowActionsMenu label={label}>
                {rec.generatedMarkup && (
                  <>
                    <DropdownMenuItem onClick={() => setViewingId(rec.id)}>
                      <Code />
                      View code
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        downloadFile(
                          rec.generatedMarkup ?? "",
                          schemaFilename(rec),
                          "text/html",
                        )
                      }
                    >
                      <Download />
                      Download
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuItem
                  variant="destructive"
                  disabled={pending}
                  onClick={() => dismissMutation.mutate(rec.id)}
                >
                  <X />
                  Dismiss
                </DropdownMenuItem>
              </RowActionsMenu>
            )}
          </div>
        );
      },
    }),
  ];

  const needle = search.trim().toLowerCase();
  const rows = needle
    ? recommendations.filter((rec) =>
        [
          rec.schemaType,
          rec.pageUrl ?? rec.domain,
          STAGE_LABELS[rec.stage],
        ].some((value) => value.toLowerCase().includes(needle)),
      )
    : recommendations;
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { sorting },
    onSortingChange: setSorting,
    withSorting: true,
  });
  const viewing = recommendations.find((rec) => rec.id === viewingId) ?? null;

  return (
    <>
      <DataTable
        table={table}
        empty={{ title: "No recommendations yet" }}
        isFiltered={needle !== ""}
        onClearFilters={() => setSearch("")}
        toolbar={
          <DataTableToolbar
            actions={
              <ExportMenu
                actions={EXPORT_ACTIONS}
                onExport={(format) => void exportRecommendations(rows, format)}
              />
            }
          >
            <h2 className="text-sm font-semibold">Recommendations</h2>
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search type, page or stage"
              aria-label="Search recommendations by type, page or stage"
              className="w-56"
            />
          </DataTableToolbar>
        }
      />
      <Dialog
        open={viewing?.generatedMarkup != null}
        onOpenChange={(open) => {
          if (!open) setViewingId(null);
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          {viewing?.generatedMarkup != null && (
            <>
              <DialogHeader>
                <DialogTitle>{viewing.schemaType} markup</DialogTitle>
                <DialogDescription>
                  Add this to your site, then mark it deployed to re-check.
                </DialogDescription>
              </DialogHeader>
              <pre className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 text-xs">
                {viewing.generatedMarkup}
              </pre>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {viewing.instructions.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <div className="flex justify-end gap-2">
                <CopyButton
                  value={viewing.generatedMarkup}
                  successMessage="Markup copied"
                  label="Copy code"
                />
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    downloadFile(
                      viewing.generatedMarkup ?? "",
                      schemaFilename(viewing),
                      "text/html",
                    )
                  }
                >
                  <Download data-icon="inline-start" />
                  Download
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
