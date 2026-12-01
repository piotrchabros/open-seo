import { createFileRoute } from "@tanstack/react-router";
import { PromptIntelligencePage } from "@/client/features/prompt-intelligence/PromptIntelligencePage";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute("/_app/p/$projectId/prompt-intelligence")({
  head: () => pageHead("Prompt Intelligence"),
  component: PromptIntelligenceRoute,
});

function PromptIntelligenceRoute() {
  const { projectId } = Route.useParams();

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-5" key={projectId}>
        <ProjectWebsiteGate projectId={projectId}>
          <PromptIntelligencePage projectId={projectId} />
        </ProjectWebsiteGate>
      </div>
    </div>
  );
}
