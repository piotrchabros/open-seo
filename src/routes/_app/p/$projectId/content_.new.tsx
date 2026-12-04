import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EmptyState } from "@/client/components/EmptyState";
import { OpenRouterKeyGate } from "@/client/features/ai-visibility/OpenRouterKeyGate";
import { NewArticleMenu } from "@/client/features/content/NewArticleMenu";
import { contentItemQueryOptions } from "@/client/features/content/queries";
import { WizardShell } from "@/client/features/content/wizard/WizardShell";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { contentWizardSearchSchema } from "@/types/schemas/content";

export const Route = createFileRoute("/_app/p/$projectId/content_/new")({
  head: () => pageHead("New article"),
  validateSearch: contentWizardSearchSchema,
  loaderDeps: ({ search }) => ({ itemId: search.itemId }),
  loader: ({ params, deps }) => {
    if (!deps.itemId) return;
    void queryClient.prefetchQuery(
      contentItemQueryOptions(params.projectId, deps.itemId),
    );
  },
  component: NewArticleRoute,
});

function NewArticleRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const { itemId, step } = Route.useSearch();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <OpenRouterKeyGate
            projectId={projectId}
            description="Article generation uses OpenRouter to write from your knowledge. The library still works without a key."
          >
            {itemId ? (
              <WizardShell
                key={itemId}
                projectId={projectId}
                itemId={itemId}
                step={step}
                onStepChange={(nextStep) => {
                  void navigate({
                    search: (prev) => ({ ...prev, step: nextStep }),
                    replace: true,
                  });
                }}
              />
            ) : (
              <EmptyState
                title="Start a new article"
                action={<NewArticleMenu projectId={projectId} />}
              />
            )}
          </OpenRouterKeyGate>
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
