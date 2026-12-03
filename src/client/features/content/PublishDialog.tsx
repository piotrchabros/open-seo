import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FormDialog } from "@/client/components/FormDialog";
import { Button } from "@/client/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/client/components/ui/field";
import { Input } from "@/client/components/ui/input";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { updateContentStatus } from "@/serverFunctions/content";
import { growthActionsQueryKey } from "@/client/features/growth-actions/queryKey";
import { contentQueryKey } from "./queries";

/** Marks an article as published at the URL the user pastes. */
export function PublishDialog({
  projectId,
  item,
  onClose,
}: {
  projectId: string;
  item: { id: string; title: string; publicationUrl: string | null };
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  const inputId = useId();
  const [url, setUrl] = useState(item.publicationUrl ?? "");
  const next = url.trim();

  const publish = useMutation({
    mutationFn: () =>
      updateContentStatus({
        data: {
          projectId,
          itemId: item.id,
          status: "published",
          publicationUrl: next,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: growthActionsQueryKey(projectId),
      });
      toast.success("Marked as published.");
      onClose();
    },
  });

  return (
    <FormDialog
      title="Mark as published"
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={!next || publish.isPending}
          >
            {publish.isPending ? "Saving…" : "Mark as published"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          publish.mutate();
        }}
      >
        <Field>
          <FieldLabel htmlFor={inputId}>Published URL</FieldLabel>
          <Input
            id={inputId}
            type="url"
            autoFocus
            placeholder="https://example.com/your-article"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <FieldDescription>
            Paste the URL where this article is live. Citations of this URL
            count toward the article.
          </FieldDescription>
          {publish.isError ? (
            <FieldError>
              {getStandardErrorMessage(
                publish.error,
                "Could not mark the article as published.",
              )}
            </FieldError>
          ) : null}
        </Field>
      </form>
    </FormDialog>
  );
}
