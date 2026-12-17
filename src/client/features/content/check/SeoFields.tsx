import { useAppForm } from "@/client/components/form/useAppForm";
import { Button } from "@/client/components/ui/button";
import type { ContentItemView } from "@/types/schemas/content";
import { useSaveSeo } from "./useSaveSeo";

const MAX_SYNONYMS = 5;

export type SeoFormValues = {
  focusKeyphrase: string;
  synonyms: string;
  seoTitle: string;
  metaDescription: string;
  slug: string;
  cornerstone: boolean;
  noindex: boolean;
  canonicalUrl: string;
};

export function splitSynonyms(value: string) {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function seoFormValues(seo: ContentItemView["seo"]): SeoFormValues {
  return {
    focusKeyphrase: seo.focusKeyphrase ?? "",
    synonyms: seo.synonyms.join(", "),
    seoTitle: seo.seoTitle ?? "",
    metaDescription: seo.metaDescription ?? "",
    slug: seo.slug ?? "",
    cornerstone: seo.cornerstone,
    noindex: seo.noindex,
    canonicalUrl: seo.canonicalUrl ?? "",
  };
}

/** A slug from the SEO title or title, diacritics folded like the checker folds them. */
function suggestSlug(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ł/g, "l")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .slice(0, 100)
    .replace(/^-+|-+$/g, "");
}

export function SeoFields({
  projectId,
  item,
  onValuesChange,
}: {
  projectId: string;
  item: ContentItemView;
  onValuesChange: (values: SeoFormValues) => void;
}) {
  const save = useSaveSeo(projectId, item.id);
  const form = useAppForm({
    defaultValues: seoFormValues(item.seo),
    listeners: {
      onChange: ({ formApi }) => onValuesChange(formApi.state.values),
      onChangeDebounceMs: 400,
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        ...value,
        canonicalUrl: value.canonicalUrl.trim(),
        synonyms: splitSynonyms(value.synonyms),
      });
    },
  });
  const showSuggestions =
    item.origin !== "optimize" && item.keyphraseSuggestions.length > 0;

  return (
    <form.AppForm>
      <form.Form className="space-y-4 rounded-lg border p-4">
        <h3 className="text-sm font-medium">SEO settings</h3>
        <div className="space-y-2">
          <form.AppField name="focusKeyphrase">
            {(field) => <field.TextField label="Focus keyphrase" />}
          </form.AppField>
          {showSuggestions && (
            <form.Subscribe selector={(state) => state.values.focusKeyphrase}>
              {(keyphrase) =>
                keyphrase === "" && (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    Suggestions:
                    {item.keyphraseSuggestions.map((s) => (
                      <Button
                        key={s}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => form.setFieldValue("focusKeyphrase", s)}
                      >
                        {s}
                      </Button>
                    ))}
                  </div>
                )
              }
            </form.Subscribe>
          )}
        </div>
        <form.AppField
          name="synonyms"
          validators={{
            onChange: ({ value }) =>
              splitSynonyms(value).length > MAX_SYNONYMS
                ? "Up to 5 synonyms."
                : undefined,
          }}
        >
          {(field) => (
            <field.TextField
              label="Synonyms"
              description="Comma-separated, up to 5."
            />
          )}
        </form.AppField>
        <form.AppField name="seoTitle">
          {(field) => (
            <field.TextField
              label="SEO title"
              description={`${field.state.value.length} characters. Aim for 30–60.`}
            />
          )}
        </form.AppField>
        <form.AppField name="metaDescription">
          {(field) => (
            <field.TextareaField
              label="Meta description"
              rows={3}
              description={`${field.state.value.length} characters. Aim for 120–156.`}
            />
          )}
        </form.AppField>
        <div className="space-y-2">
          <form.AppField name="slug">
            {(field) => <field.TextField label="Slug" />}
          </form.AppField>
          <form.Subscribe
            selector={(state) =>
              state.values.slug === ""
                ? suggestSlug(state.values.seoTitle || item.title)
                : ""
            }
          >
            {(suggestion) =>
              suggestion && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  Suggestion:
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => form.setFieldValue("slug", suggestion)}
                  >
                    {suggestion}
                  </Button>
                </div>
              )
            }
          </form.Subscribe>
        </div>
        <form.AppField name="cornerstone">
          {(field) => (
            <field.SwitchField
              label="Cornerstone content"
              description="One of your most important articles. The check asks for at least 900 words and an outbound link."
            />
          )}
        </form.AppField>
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm font-medium">
            Advanced
          </summary>
          <div className="space-y-4 pt-3">
            <form.AppField name="noindex">
              {(field) => (
                <field.SwitchField
                  label="Hide from search results (noindex)"
                  description="Apply it as a robots noindex tag when you publish, for pages such as thank-you or policy pages."
                />
              )}
            </form.AppField>
            <form.AppField
              name="canonicalUrl"
              validators={{
                onChange: ({ value }) =>
                  value === "" || /^https?:\/\/\S+$/.test(value.trim())
                    ? undefined
                    : "Use a full http or https URL.",
              }}
            >
              {(field) => (
                <field.TextField
                  label="Canonical URL"
                  description="Only when another page is the original. Leave empty to use the article's own URL."
                />
              )}
            </form.AppField>
          </div>
        </details>
        <form.SubmitButton>Save SEO settings</form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
