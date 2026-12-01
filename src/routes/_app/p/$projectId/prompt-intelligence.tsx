import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { PromptIntelligencePage } from "@/client/features/prompt-intelligence/PromptIntelligencePage";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { pageHead } from "@/client/lib/pageHead";
import { AI_PROMPT_LIMIT } from "@/shared/ai-visibility";

export const Route = createFileRoute("/_app/p/$projectId/prompt-intelligence")({
  head: () => pageHead("Prompt Intelligence"),
  validateSearch: z.object({
    promptIds: z
      .array(z.string().uuid())
      .min(1)
      .max(AI_PROMPT_LIMIT)
      .optional()
      .catch(undefined),
  }),
  component: PromptIntelligenceRoute,
});

function PromptIntelligenceRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <PromptIntelligencePage
            projectId={projectId}
            promptIds={search.promptIds}
            onClearPromptIds={() => {
              void navigate({ search: {}, replace: true });
            }}
          />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
