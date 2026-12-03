import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import type { ErrorCode } from "@/shared/error-codes";
import {
  generateOutreachDraft,
  recheckGrowthAction,
  startActionContent,
  submitActionIndexing,
} from "@/serverFunctions/growthActions";
import { invalidateActionData } from "./queries";

/** Only the error code reaches the client, so each step words its own. */
function toastStepError(
  error: unknown,
  fallback: string,
  texts: Partial<Record<ErrorCode, string>>,
) {
  const code = getErrorCode(error);
  toast.error(
    (code && texts[code]) ?? getStandardErrorMessage(error, fallback),
  );
}

export function useStartActionContent(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (actionId: string) =>
      startActionContent({ data: { projectId, actionId } }),
    onError: (error) =>
      toastStepError(error, "Could not start the content.", {
        NOT_FOUND: "This action no longer exists.",
        CONFLICT: "This action is no longer open.",
        VALIDATION_ERROR:
          "We couldn't read a page for this action. Check its page URL and try again.",
      }),
    // Not awaited, so the caller can open the content right away.
    onSettled: () => {
      void invalidateActionData(queryClient, projectId);
    },
  });
}

export function useSubmitActionIndexing(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    /** Call only after the user confirmed these exact URLs. */
    mutationFn: (input: { actionId: string; urls: string[] }) =>
      submitActionIndexing({ data: { projectId, ...input, confirmed: true } }),
    onSuccess: ({ submitted, skipped, errors }) => {
      const skippedNote = skipped.length
        ? ` ${skipped.length} ${skipped.length === 1 ? "was" : "were"} not submitted.`
        : "";
      if (submitted === 0) {
        toast.warning("No pages were submitted for indexing.");
      } else {
        toast.success(
          `Submitted ${submitted} page${submitted === 1 ? "" : "s"} for indexing.${skippedNote}`,
        );
      }
      for (const message of errors) toast.error(message);
    },
    onError: (error) =>
      toastStepError(error, "Could not submit the pages.", {
        NOT_FOUND: "This action no longer exists.",
        CONFLICT: "This action is no longer open.",
        VALIDATION_ERROR:
          "Could not submit these pages. Check that the project has a website and that the pages still belong to this action.",
      }),
    // Also after an error: some pages may have been submitted.
    onSettled: () => invalidateActionData(queryClient, projectId),
  });
}

export function useRecheckAction(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { actionId: string; confirmed?: boolean }) =>
      recheckGrowthAction({ data: { projectId, ...input } }),
    onSuccess: () => {
      toast.success("Re-check started.");
    },
    onError: (error) =>
      toastStepError(error, "Could not start the re-check.", {
        NOT_FOUND: "This action no longer exists.",
        CONFLICT:
          "A re-check is already running, or this action can no longer be re-checked.",
        VALIDATION_ERROR:
          "A page check can't confirm this action. Run a new site audit or schema check.",
      }),
    // Also after an error: a re-check started elsewhere should show up.
    onSettled: () => invalidateActionData(queryClient, projectId),
  });
}

export function useGenerateOutreachDraft(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    /** Call only after the user confirmed this cost. */
    mutationFn: (input: { actionId: string; maxCostUsd: number }) =>
      generateOutreachDraft({ data: { projectId, ...input } }),
    onSuccess: () => {
      toast.success("Draft written.");
    },
    onError: (error) =>
      toastStepError(error, "Could not write the draft.", {
        NOT_FOUND: "This action no longer exists.",
        CONFLICT: "This action is no longer open.",
        VALIDATION_ERROR:
          "The estimate changed. Review the new cost before starting.",
        OPENROUTER_AUTH_FAILED:
          "The model key was refused. Check your OpenRouter API key.",
      }),
    // Also after an error: it refreshes the estimate the person confirms.
    onSettled: () => invalidateActionData(queryClient, projectId),
  });
}
