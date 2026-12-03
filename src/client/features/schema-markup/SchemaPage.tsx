import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState } from "@/client/components/EmptyState";
import { FormDialog } from "@/client/components/FormDialog";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent } from "@/client/components/ui/card";
import {
  ProjectProfileForm,
  projectProfileQueryOptions,
} from "@/client/features/project-profile/ProjectProfileForm";
import { projectsQueryOptions } from "@/client/features/projects/projectQueries";
import type {
  SchemaOverview,
  SchemaOverviewFilters,
  SchemaSearch,
} from "@/types/schemas/schemaMarkup";
import { SchemaCheckForm } from "./SchemaCheckForm";
import { SchemaHistory } from "./SchemaHistory";
import { SchemaLoopBanner } from "./SchemaLoopBanner";
import { SchemaRecommendations } from "./SchemaRecommendations";
import { SchemaTypeGenerator } from "./SchemaTypeGenerator";
import { schemaOverviewQueryOptions } from "./queries";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function SchemaPage({
  projectId,
  search,
  onCloseRecommendation,
}: {
  projectId: string;
  search: SchemaSearch;
  onCloseRecommendation: () => void;
}) {
  const [filters, setFilters] = useState<SchemaOverviewFilters>({});
  const [editingProfile, setEditingProfile] = useState(false);
  const overviewQuery = useQuery(schemaOverviewQueryOptions(projectId));
  const projectsQuery = useQuery(projectsQueryOptions());
  const profileQuery = useQuery(projectProfileQueryOptions(projectId));

  const domain = projectsQuery.data?.find(
    (row) => row.id === projectId,
  )?.domain;
  const defaultUrl = domain ? `https://${domain}` : "";
  const needsProfile = profileQuery.data && !profileQuery.data.legalName;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Schema markup"
        description="Check the structured data on your pages, then generate and deploy what is missing."
      />
      <QueryState
        query={overviewQuery}
        errorFallback="Could not load schema markup."
      >
        {(overview) => (
          <>
            {search.recommendation &&
              !overview.recommendations.some(
                (rec) => rec.id === search.recommendation,
              ) && (
                <Alert variant="info">
                  <AlertDescription>
                    This recommendation is no longer in the list. It may have
                    been dismissed. Check the page again to see what is missing.
                  </AlertDescription>
                </Alert>
              )}
            {!search.recommendation && (search.type || search.url) && (
              <SchemaTypeGenerator
                key={`${search.type} ${search.url}`}
                projectId={projectId}
                defaultType={search.type ?? null}
                defaultUrl={search.url ?? defaultUrl}
              />
            )}
            <SchemaLoopBanner recommendations={overview.recommendations} />
            {needsProfile && (
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-medium">Complete your company profile</p>
                    <p className="text-sm text-muted-foreground">
                      Organization and LocalBusiness markup is built from your
                      business details.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => setEditingProfile(true)}
                  >
                    Add details
                  </Button>
                </CardContent>
              </Card>
            )}
            <UsageBanner usage={overview.usage} />
            <SchemaCheckForm
              projectId={projectId}
              defaultUrl={defaultUrl}
              usage={overview.usage}
            />
            {overview.latestCheck === null ? (
              <EmptyState
                title="No schema checks yet"
                description="Check a page or your whole site to see which structured data is present and what to add."
              />
            ) : (
              <>
                <SchemaRecommendations
                  projectId={projectId}
                  recommendations={overview.recommendations}
                  linkedId={search.recommendation}
                  onCloseLinked={onCloseRecommendation}
                />
                <SchemaHistory
                  projectId={projectId}
                  filters={filters}
                  onFiltersChange={setFilters}
                />
              </>
            )}
          </>
        )}
      </QueryState>
      {editingProfile && (
        <FormDialog
          title="Company profile"
          onClose={() => setEditingProfile(false)}
          actions={
            <Button variant="outline" onClick={() => setEditingProfile(false)}>
              Close
            </Button>
          }
        >
          <ProjectProfileForm
            projectId={projectId}
            onSaved={() => setEditingProfile(false)}
          />
        </FormDialog>
      )}
    </div>
  );
}

function UsageBanner({ usage }: { usage: SchemaOverview["usage"] }) {
  if (usage.limit === null) return null;
  return (
    <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
      {usage.used} / {usage.limit} checks this month · resets{" "}
      {formatDate(usage.resetsAt)}
    </p>
  );
}
