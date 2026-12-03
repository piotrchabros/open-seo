import { createFileRoute } from "@tanstack/react-router";
import { FanOutQueries } from "@/client/features/ai-visibility/FanOutQueries";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute(
  "/_app/p/$projectId/ai-visibility/fan-out",
)({
  head: () => pageHead("Fan-out Queries"),
  component: FanOutRoute,
});

function FanOutRoute() {
  const { projectId } = Route.useParams();
  return <FanOutQueries key={projectId} projectId={projectId} />;
}
