import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { KnowledgePage } from "@/client/features/knowledge/KnowledgePage";
import { knowledgeListQueryOptions } from "@/client/features/knowledge/queries";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { knowledgeSearchSchema } from "@/types/schemas/knowledge";

export const Route = createFileRoute("/_app/p/$projectId/knowledge")({
  head: () => pageHead("Knowledge"),
  validateSearch: knowledgeSearchSchema,
  loader: ({ params }) => {
    void queryClient.prefetchQuery(
      knowledgeListQueryOptions(params.projectId, "all"),
    );
  },
  component: KnowledgeRoute,
});

function KnowledgeRoute() {
  const { projectId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <KnowledgePage
          projectId={projectId}
          tab={tab}
          onTabChange={(next) => void navigate({ search: { tab: next } })}
        />
      </div>
    </div>
  );
}
