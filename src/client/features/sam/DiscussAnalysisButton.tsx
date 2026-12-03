import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/client/components/ui/button";
import { invalidateSamSessions } from "@/client/features/sam/samQueries";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { startAnalysisConversation } from "@/serverFunctions/sam";

/** Opens a chat with the AI Agent that starts from this analysis. */
export function DiscussAnalysisButton({
  projectId,
  analysisId,
}: {
  projectId: string;
  analysisId: string;
}) {
  const navigate = useNavigate();
  const discuss = useMutation({
    mutationFn: () =>
      startAnalysisConversation({ data: { projectId, analysisId } }),
    onSuccess: async ({ sessionId }) => {
      // SamChat treats a session id missing from the cached list as archived.
      await invalidateSamSessions(projectId);
      await navigate({
        to: "/p/$projectId/sam",
        params: { projectId },
        search: { s: sessionId },
      });
    },
    onError: (error) => toast.error(getStandardErrorMessage(error)),
  });
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={discuss.isPending}
      onClick={() => discuss.mutate()}
    >
      {discuss.isPending ? "Opening…" : "Discuss in AI Agent"}
    </Button>
  );
}
