import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/client/components/ui/field";
import { Input } from "@/client/components/ui/input";
import { reportCrmStatusQueryKey } from "@/client/features/reports/shared";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { sendReportToCrm } from "@/serverFunctions/reports";
import { parseCrmTargetUrl } from "@/shared/crm-target";
import type { SendReportToCrmResult } from "@/types/schemas/reportCrm";

const PDF_STATUS_LABELS = {
  pending: "The CRM is preparing the PDF.",
  ready: "The PDF is ready in the CRM.",
  failed: "The CRM could not make the PDF.",
} as const;

export function SendToCrmDialog({
  projectId,
  reportId,
  title,
  crmOrigin,
  onClose,
}: {
  projectId: string;
  reportId: string;
  title: string;
  crmOrigin: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const inputId = useId();
  const [input, setInput] = useState("");
  const target = input.trim() ? parseCrmTargetUrl(input, crmOrigin) : null;
  const invalid = input.trim() !== "" && !target;

  const mutation = useMutation({
    meta: { errorToast: false },
    mutationFn: () =>
      sendReportToCrm({ data: { projectId, reportId, crmUrl: input.trim() } }),
    onSuccess: (result) => {
      if (!result.ok) return;
      void queryClient.invalidateQueries({
        queryKey: reportCrmStatusQueryKey(projectId, reportId),
      });
    },
  });
  const result: SendReportToCrmResult | undefined = mutation.data;
  const sent = result?.ok ? result : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader className="min-w-0 pr-8">
          <DialogTitle>Send to CRM</DialogTitle>
          <DialogDescription className="truncate">{title}</DialogDescription>
        </DialogHeader>

        {sent ? (
          <div className="space-y-2 text-sm">
            <p>
              {sent.status === "updated"
                ? "Sent again as a new version."
                : "Sent to the CRM."}{" "}
              Version {sent.delivery.version}.
            </p>
            <p>
              <SafeExternalLink
                url={sent.delivery.crmUrl}
                label="Open in the CRM"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              />
            </p>
            <p className="text-muted-foreground">
              {PDF_STATUS_LABELS[sent.delivery.pdfStatus]}
            </p>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (target && !mutation.isPending) mutation.mutate();
            }}
          >
            <Field data-invalid={invalid || undefined}>
              <FieldLabel htmlFor={inputId}>CRM link</FieldLabel>
              <Input
                id={inputId}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={`${crmOrigin}/pipeline/…`}
                aria-invalid={invalid}
                autoFocus
              />
              {target ? (
                <FieldDescription>
                  Recognised: {target.entityType}
                </FieldDescription>
              ) : (
                <FieldDescription>
                  Paste a link to a deal, lead, contact or account in your CRM.
                </FieldDescription>
              )}
              {invalid ? (
                <FieldError>
                  That isn't a deal, lead, contact or account link on{" "}
                  {crmOrigin}.
                </FieldError>
              ) : null}
            </Field>
            {result && !result.ok ? (
              <p role="alert" className="text-sm text-destructive">
                {result.error.message}
              </p>
            ) : null}
            {mutation.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {getStandardErrorMessage(
                  mutation.error,
                  "Failed to send the report",
                )}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!target || mutation.isPending}>
                {mutation.isPending ? "Sending…" : "Send"}
              </Button>
            </DialogFooter>
          </form>
        )}
        {sent ? (
          <DialogFooter>
            <Button onClick={onClose}>Done</Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
