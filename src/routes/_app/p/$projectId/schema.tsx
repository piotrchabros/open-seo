import { createFileRoute } from "@tanstack/react-router";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { schemaOverviewQueryOptions } from "@/client/features/schema-markup/queries";
import { SchemaPage } from "@/client/features/schema-markup/SchemaPage";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";

export const Route = createFileRoute("/_app/p/$projectId/schema")({
  head: () => pageHead("Schema markup"),
  loader: ({ params }) => {
    void queryClient.prefetchQuery(
      schemaOverviewQueryOptions(params.projectId, {}),
    );
  },
  component: SchemaRoute,
});

function SchemaRoute() {
  const { projectId } = Route.useParams();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <SchemaPage projectId={projectId} />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
