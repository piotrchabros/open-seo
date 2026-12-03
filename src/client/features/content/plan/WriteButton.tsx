import { Link, useNavigate } from "@tanstack/react-router";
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

  const needsKey = !contentItemId && access.status === "setup";
  return (
    <div className="space-y-1">
      <Button
        size="sm"
        variant="outline"
        // Opening an existing article only navigates, so it needs no key.
        disabled={!contentItemId && access.status !== "ready"}
        pending={start.isPending}
        onClick={() => {
          if (contentItemId) open(contentItemId);
          else if (actionId) {
            start.mutate(actionId, { onSuccess: ({ itemId }) => open(itemId) });
          }
        }}
      >
        {contentItemId ? "Open article" : "Write"}
      </Button>
      {needsKey ? (
        <p className="text-xs text-muted-foreground">
          Needs an OpenRouter API key to write the article.{" "}
          <Link
            to="/help/openrouter-api-key"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Set it up
          </Link>
        </p>
      ) : null}
    </div>
  );
}
