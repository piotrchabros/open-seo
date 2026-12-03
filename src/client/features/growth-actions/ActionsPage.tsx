import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { sum, values } from "remeda";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { formatRelativeTime } from "@/client/lib/relative-time";
import {
  actionsSearchSchema,
  type ActionsSearch,
} from "@/types/schemas/growthActions";
import { ActionForm } from "./ActionForm";
import { ActionSheet } from "./ActionSheet";
import { AnalysisPanel } from "./AnalysisPanel";
import { AnalysisStartDialog } from "./AnalysisStartDialog";
import { ImpactTable } from "./ImpactTable";
import { IssuesTable } from "./IssuesTable";
import {
  growthActionsQueryOptions,
  growthAnalysesQueryOptions,
  growthImpactQueryOptions,
  growthIssuesQueryOptions,
  isAnalysisActive,
  type ActionList,
} from "./queries";
import { ReviewList } from "./ReviewList";
import { TasksTable } from "./TasksTable";

/** Names the checks that find work, instead of a bare zero. */
function NoActions({ projectId }: { projectId: string }) {
  return (
    <EmptyState
      title="No actions yet"
      description="Actions come from what your checks find. Run one of these, or create an action yourself."
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to="/p/$projectId/audit" params={{ projectId }} />}
          >
            Run a site audit
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to="/p/$projectId/schema" params={{ projectId }} />}
          >
            Check schema markup
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={
              <Link to="/p/$projectId/ai-visibility" params={{ projectId }} />
            }
          >
            Track prompts
          </Button>
        </div>
      }
    />
  );
}

export function ActionsPage({
  projectId,
  search,
  onSearchChange,
}: {
  projectId: string;
  search: ActionsSearch;
  onSearchChange: (patch: Partial<ActionsSearch>) => void;
}) {
  const { tab } = search;
  const [creating, setCreating] = useState(false);
  // Only the open tab's list is loaded. Issues uses the Review list for counts.
  const listQuery = useQuery(
    tab === "tasks"
      ? growthActionsQueryOptions(projectId, "tasks", search.status)
      : growthActionsQueryOptions(projectId, "review"),
  );
  const issuesQuery = useQuery({
    ...growthIssuesQueryOptions(projectId),
    enabled: tab === "issues",
  });

  const analysesQuery = useQuery({
    ...growthAnalysesQueryOptions(projectId),
    // Also on another tab while a run is active, so its end refreshes the lists.
    enabled: (query) =>
      tab === "analysis" ||
      (query.state.data?.some((row) => isAnalysisActive(row.status)) ?? false),
  });
  const [analysisDialog, setAnalysisDialog] = useState<{
    resumeAnalysisId?: string;
  } | null>(null);

  const impactQuery = useQuery({
    ...growthImpactQueryOptions(projectId),
    enabled: tab === "impact",
  });

  // Every list carries the counts of all actions. The newest answer is kept, so
  // a tab that is loading or cached does not change them. Placeholder data has
  // no update time and is skipped.
  const [newest, setNewest] = useState<{ at: number; list?: ActionList }>({
    at: 0,
  });
  if (listQuery.data && listQuery.dataUpdatedAt > newest.at) {
    setNewest({ at: listQuery.dataUpdatedAt, list: listQuery.data });
  }
  const { counts, syncedAt } = newest.list ?? {};
  const hasNoActions = counts !== undefined && sum(values(counts)) === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Actions"
        description={
          <>
            Everything your checks found, as one list of work.
            {syncedAt ? ` Updated ${formatRelativeTime(syncedAt)}.` : null}
          </>
        }
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" />
            Create action
          </Button>
        }
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const parsed = actionsSearchSchema.shape.tab.safeParse(value);
          if (parsed.success) onSearchChange({ tab: parsed.data });
        }}
        className="gap-4"
      >
        <TabsList
          aria-label="Actions"
          className="h-9 max-w-full justify-start overflow-x-auto"
        >
          <TabsTrigger value="review" className="px-3">
            Review{counts ? ` (${counts.proposed})` : null}
          </TabsTrigger>
          <TabsTrigger value="tasks" className="px-3">
            Tasks
            {counts
              ? ` (${counts.open + counts.in_progress + counts.done + counts.measured})`
              : null}
          </TabsTrigger>
          <TabsTrigger value="issues" className="px-3">
            Issues
          </TabsTrigger>
          <TabsTrigger value="analysis" className="px-3">
            Analysis
          </TabsTrigger>
          <TabsTrigger value="impact" className="px-3">
            Impact
          </TabsTrigger>
        </TabsList>
        <TabsContent value="review">
          <QueryState query={listQuery} errorFallback="Could not load actions.">
            {(list) =>
              hasNoActions ? (
                <NoActions projectId={projectId} />
              ) : list.actions.length === 0 ? (
                <EmptyState
                  title="Nothing to review"
                  description="New findings from your checks appear here."
                />
              ) : (
                <ReviewList
                  projectId={projectId}
                  list={list}
                  search={search}
                  onSearchChange={onSearchChange}
                />
              )
            }
          </QueryState>
        </TabsContent>
        <TabsContent value="tasks">
          <QueryState query={listQuery} errorFallback="Could not load actions.">
            {(list) =>
              hasNoActions ? (
                <NoActions projectId={projectId} />
              ) : (
                <TasksTable
                  projectId={projectId}
                  list={list}
                  isRefreshing={listQuery.isPlaceholderData}
                  search={search}
                  onSearchChange={onSearchChange}
                />
              )
            }
          </QueryState>
        </TabsContent>
        <TabsContent value="issues">
          <QueryState
            query={issuesQuery}
            errorFallback="Could not load issues."
          >
            {(data) => (
              <IssuesTable
                projectId={projectId}
                data={data}
                search={search}
                onSearchChange={onSearchChange}
              />
            )}
          </QueryState>
        </TabsContent>
        <TabsContent value="analysis">
          <QueryState
            query={analysesQuery}
            errorFallback="Could not load analyses."
          >
            {(history) => (
              <AnalysisPanel
                projectId={projectId}
                history={history}
                search={search}
                onSearchChange={onSearchChange}
                onStart={() => setAnalysisDialog({})}
                onResume={(id) => setAnalysisDialog({ resumeAnalysisId: id })}
              />
            )}
          </QueryState>
        </TabsContent>
        <TabsContent value="impact">
          <QueryState
            query={impactQuery}
            errorFallback="Could not load the impact."
          >
            {(data) => (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  The change after the action, over equal periods before and
                  after it was done. Other changes can affect these values too.
                </p>
                <ImpactTable
                  data={data.rows}
                  search={search}
                  onSearchChange={onSearchChange}
                />
              </div>
            )}
          </QueryState>
        </TabsContent>
      </Tabs>
      <ActionSheet
        projectId={projectId}
        actionId={search.actionId ?? null}
        onClose={() => onSearchChange({ actionId: undefined })}
      />
      {analysisDialog ? (
        <AnalysisStartDialog
          projectId={projectId}
          resumeAnalysisId={analysisDialog.resumeAnalysisId}
          onClose={() => setAnalysisDialog(null)}
          onOpenAnalysis={(analysisId) => {
            setAnalysisDialog(null);
            onSearchChange({ analysisId, q: undefined, type: undefined });
          }}
        />
      ) : null}
      {creating ? (
        <ActionForm
          projectId={projectId}
          onClose={() => setCreating(false)}
          onSaved={(actionId) => {
            setCreating(false);
            onSearchChange({ actionId });
          }}
        />
      ) : null}
    </div>
  );
}
