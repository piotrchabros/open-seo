import { useMemo, useState } from "react";
import type { ContentItemView } from "@/types/schemas/content";
import { CheckPanel } from "./CheckPanel";
import { GooglePreview } from "./GooglePreview";
import { KeyphraseSuggestions } from "./KeyphraseSuggestions";
import { SeoFields, seoFormValues, splitSynonyms } from "./SeoFields";
import type { SeoFormValues } from "./SeoFields";

export function CheckSidebar({
  projectId,
  item,
  markdown,
  onLocate,
}: {
  projectId: string;
  item: ContentItemView;
  markdown: string;
  onLocate: (paragraph: number) => void;
}) {
  const s = item.seo;
  // Keyed on the saved values so the form resets after a save.
  const key = JSON.stringify([
    s.focusKeyphrase,
    s.synonyms,
    s.seoTitle,
    s.metaDescription,
    s.slug,
    s.cornerstone,
    s.noindex,
    s.canonicalUrl,
  ]);
  // Unsaved form values, so the check follows what the user types; dropped once a save changes the key.
  const [draft, setDraft] = useState<{
    key: string;
    values: SeoFormValues;
  } | null>(null);
  const values = useMemo(
    () => (draft?.key === key ? draft.values : seoFormValues(item.seo)),
    [draft, key, item.seo],
  );
  const seo = useMemo(
    () => ({
      title: values.seoTitle || item.title,
      metaDescription: values.metaDescription || null,
      slug: values.slug || null,
      keyphrase: values.focusKeyphrase || null,
      synonyms: splitSynonyms(values.synonyms),
      cornerstone: values.cornerstone,
    }),
    [values, item.title],
  );

  return (
    <div className="space-y-4">
      <KeyphraseSuggestions projectId={projectId} item={item} />
      <SeoFields
        key={key}
        projectId={projectId}
        item={item}
        onValuesChange={(next) => setDraft({ key, values: next })}
      />
      <GooglePreview
        title={seo.title}
        metaDescription={values.metaDescription}
        slug={values.slug}
        domain={item.projectDomain}
        markdown={markdown}
        noindex={values.noindex}
      />
      <CheckPanel
        projectId={projectId}
        item={item}
        markdown={markdown}
        seo={seo}
        onLocate={onLocate}
      />
    </div>
  );
}
