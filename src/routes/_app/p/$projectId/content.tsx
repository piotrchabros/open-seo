import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ContentPage } from "@/client/features/content/ContentPage";
import {
  contentOverviewQueryOptions,
  contentRange,
} from "@/client/features/content/queries";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { contentSearchSchema } from "@/types/schemas/content";

export const Route = createFileRoute("/_app/p/$projectId/content")({
  head: () => pageHead("Content"),
  validateSearch: contentSearchSchema,
  loader: ({ params }) => {
    const { from, to } = contentRange(6);
    void queryClient.prefetchQuery(
      contentOverviewQueryOptions(params.projectId, from, to),
    );
  },
  component: ContentRoute,
});

function ContentRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <ContentPage
            projectId={projectId}
            tab={search.tab}
            onTabChange={(tab) => {
              void navigate({ search: { tab }, replace: true });
            }}
          />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
