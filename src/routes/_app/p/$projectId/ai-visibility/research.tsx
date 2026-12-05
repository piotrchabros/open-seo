import { createFileRoute } from "@tanstack/react-router";
import { Link2, ListPlus, MessagesSquare } from "lucide-react";
import { z } from "zod";
import { AI_RESEARCH_SOURCES } from "@/shared/ai-research-source";
import { PromptResearchPage } from "@/client/features/ai-visibility/PromptResearchPage";
import { PromptTrackingWithoutUpgradeButton } from "@/client/features/ai-visibility/shared";
import { PaidPlanGate } from "@/client/features/billing/PaidPlanGate";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute(
  "/_app/p/$projectId/ai-visibility/research",
)({
  head: () => pageHead("Prompt Research"),
  validateSearch: z.object({
    q: z.string().trim().max(100).optional(),
    source: z.enum(AI_RESEARCH_SOURCES).optional(),
  }),
  component: AiResearchRoute,
});

const PROMPT_RESEARCH_FEATURES = [
  {
    icon: MessagesSquare,
    title: "Questions about your market",
    body: "See the questions people ask about a keyword, most common first, with the AI answer from ChatGPT or Google AI Overviews.",
  },
  {
    icon: Link2,
    title: "Who gets cited",
    body: "See which sites the AI answer cited, and whether yours is one of them.",
  },
  {
    icon: ListPlus,
    title: "Track the ones that matter",
    body: "Pick the questions worth watching and add them to Prompt Tracking in one step.",
  },
];

function AiResearchRoute() {
  const { projectId } = Route.useParams();
  const { q, source } = Route.useSearch();
  return (
    <PaidPlanGate
      feature="Prompt Research"
      description="Find questions people ask about your market, see how AI answers them, and check which sites the answers cite."
      features={PROMPT_RESEARCH_FEATURES}
      alternative={<PromptTrackingWithoutUpgradeButton projectId={projectId} />}
    >
      <PromptResearchPage
        key={projectId}
        projectId={projectId}
        keyword={q}
        source={source}
      />
    </PaidPlanGate>
  );
}
