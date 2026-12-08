import { createFileRoute } from "@tanstack/react-router";
import { BacklinkChangesTable } from "@/client/features/monitoring/backlinks/BacklinkChangesTable";

export const Route = createFileRoute("/_app/p/$projectId/monitoring/backlinks")(
  {
    component: BacklinksRoute,
  },
);

function BacklinksRoute() {
  const { projectId } = Route.useParams();
  return <BacklinkChangesTable projectId={projectId} />;
}
