import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/client/components/ui/button";
import { useStartActionContent } from "@/client/features/growth-actions/actionStepMutations";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import type { PlanStatus } from "@/types/schemas/contentPlan";

/** Opens the article of a plan item in the wizard, starting it first when it has none. */
export function WriteButton({
  projectId,
  actionId,
  contentItemId,
  status,
}: {
  projectId: string;
  actionId: string | null;
  contentItemId: string | null;
  status: PlanStatus;
}) {
  const access = useSamAccess(projectId);
  const start = useStartActionContent(projectId);
  const navigate = useNavigate();
  const open = (itemId: string) =>
    void navigate({
      to: "/p/$projectId/content/new",
      params: { projectId },
      search: { itemId, step: "brief" },
    });

  if (status === "dropped" || (!contentItemId && !actionId)) return null;
  // A published article without an item has nothing left to write.
  if (status === "published" && !contentItemId) return null;

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={access.status !== "ready"}
      pending={start.isPending}
      title={
        access.status === "setup"
          ? "Needs an OpenRouter API key to write the article."
          : undefined
      }
      onClick={() => {
        if (contentItemId) open(contentItemId);
        else if (actionId) {
          start.mutate(actionId, { onSuccess: ({ itemId }) => open(itemId) });
        }
      }}
    >
      {contentItemId ? "Open article" : "Write"}
    </Button>
  );
}
