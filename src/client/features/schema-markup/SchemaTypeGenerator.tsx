import { useMutation } from "@tanstack/react-query";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { useAppForm } from "@/client/components/form/useAppForm";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { generateSchemaForType } from "@/serverFunctions/schema";
import {
  SCHEMA_GENERATABLE_TYPES,
  type SchemaGeneratableType,
} from "@/types/schemas/schemaMarkup";
import { SchemaMarkupOutput } from "./SchemaMarkupDialog";

const formSchema = z.object({
  type: z
    .enum(SCHEMA_GENERATABLE_TYPES)
    .nullable()
    .refine((type) => type !== null, "Choose a type."),
  url: z.string().trim().min(1, "Enter a URL."),
});

const TYPE_ITEMS: { value: SchemaGeneratableType | null; label: string }[] = [
  { value: null, label: "Choose a type" },
  ...SCHEMA_GENERATABLE_TYPES.map((type) => ({ value: type, label: type })),
];

/** Generates markup for a page without a recommendation; nothing is stored. */
export function SchemaTypeGenerator({
  projectId,
  defaultType,
  defaultUrl,
}: {
  projectId: string;
  defaultType: SchemaGeneratableType | null;
  defaultUrl: string;
}) {
  const mutation = useMutation({
    mutationFn: (input: { type: SchemaGeneratableType; url: string }) =>
      generateSchemaForType({ data: { projectId, ...input } }),
    meta: { errorToast: false },
  });

  const form = useAppForm({
    defaultValues: { type: defaultType, url: defaultUrl },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: formSchema },
    onSubmit: async ({ value }) => {
      if (!value.type) return;
      await mutation.mutateAsync({ type: value.type, url: value.url.trim() });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Generate markup</CardTitle>
        <CardDescription>
          Choose the type of markup to add to this page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form.AppForm>
          <form.Form className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
              <form.AppField name="type">
                {(field) => (
                  <field.SelectField label="Type" items={TYPE_ITEMS} />
                )}
              </form.AppField>
              <form.AppField name="url">
                {(field) => (
                  <field.TextField
                    label="URL"
                    placeholder="https://example.com/"
                    className="font-mono"
                  />
                )}
              </form.AppField>
            </div>
            <form.SubmitButton>Generate</form.SubmitButton>
          </form.Form>
        </form.AppForm>
        {mutation.isError && (
          <p className="text-sm text-destructive">
            {mutation.error.message === "VALIDATION_ERROR"
              ? "Could not generate the markup. Check that the page is public and has the content this type needs."
              : getStandardErrorMessage(
                  mutation.error,
                  "Could not generate the markup.",
                )}
          </p>
        )}
        {mutation.data && (
          <SchemaMarkupOutput
            markup={mutation.data.markup}
            instructions={mutation.data.instructions}
            filename={`${mutation.variables.type.toLowerCase()}-schema.html`}
          />
        )}
      </CardContent>
    </Card>
  );
}
