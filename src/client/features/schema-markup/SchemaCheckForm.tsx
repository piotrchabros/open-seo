import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { revalidateLogic } from "@tanstack/react-form";
import { FileText, Globe } from "lucide-react";
import { z } from "zod";
import { SegmentedToggle } from "@/client/components/SegmentedToggle";
import { useAppForm } from "@/client/components/form/useAppForm";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { startSchemaCheck } from "@/serverFunctions/schema";
import type {
  SchemaCheckMode,
  SchemaOverview,
} from "@/types/schemas/schemaMarkup";
import { schemaQueryKey } from "./queries";

const formSchema = z.object({
  url: z.string().trim().min(1, "Enter a URL."),
});

const MODE_ITEMS = [
  {
    value: "page",
    icon: <FileText className="size-3.5" />,
    label: "Single page",
  },
  { value: "site", icon: <Globe className="size-3.5" />, label: "Whole site" },
] satisfies Array<{
  value: SchemaCheckMode;
  icon: React.ReactNode;
  label: string;
}>;

export function SchemaCheckForm({
  projectId,
  defaultUrl,
  usage,
}: {
  projectId: string;
  defaultUrl: string;
  usage: SchemaOverview["usage"];
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<SchemaCheckMode>("page");

  const mutation = useMutation({
    mutationFn: (url: string) =>
      startSchemaCheck({ data: { projectId, mode, url } }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: schemaQueryKey(projectId) }),
  });

  const form = useAppForm({
    defaultValues: { url: defaultUrl },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: formSchema },
    onSubmit: async ({ value }) => {
      await mutation.mutateAsync(value.url.trim());
    },
  });

  return (
    <form.AppForm>
      <form.Form className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedToggle
            items={MODE_ITEMS}
            value={mode}
            onChange={setMode}
            showLabels
            disabled={mutation.isPending}
          />
          {mode === "site" && usage.limit !== null && (
            <span className="text-xs text-muted-foreground">
              {usage.used} / {usage.limit} pages this month
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-64 flex-1">
            <form.AppField name="url">
              {(field) => (
                <field.TextField
                  label="URL"
                  hideLabel
                  placeholder="https://example.com/"
                  className="font-mono"
                />
              )}
            </form.AppField>
          </div>
          <form.SubmitButton>
            {mode === "site" ? "Check site" : "Check page"}
          </form.SubmitButton>
        </div>
        {mutation.isError && (
          <p className="text-sm text-destructive">
            {getStandardErrorMessage(
              mutation.error,
              "Could not start the schema check.",
            )}
          </p>
        )}
      </form.Form>
    </form.AppForm>
  );
}
