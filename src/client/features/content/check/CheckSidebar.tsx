import { useMemo, useState } from "react";
import type { ContentItemView } from "@/types/schemas/content";
import { CheckPanel } from "./CheckPanel";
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
  ]);
  // Unsaved form values, so the check follows what the user types; dropped once a save changes the key.
  const [draft, setDraft] = useState<{
    key: string;
    values: SeoFormValues;
  } | null>(null);
  const seo = useMemo(() => {
    const v = draft?.key === key ? draft.values : seoFormValues(item.seo);
    return {
      title: v.seoTitle || item.title,
      metaDescription: v.metaDescription || null,
      slug: v.slug || null,
      keyphrase: v.focusKeyphrase || null,
      synonyms: splitSynonyms(v.synonyms),
    };
  }, [draft, key, item]);

  return (
    <div className="space-y-4">
      <KeyphraseSuggestions projectId={projectId} item={item} />
      <SeoFields
        key={key}
        projectId={projectId}
        item={item}
        onValuesChange={(values) => setDraft({ key, values })}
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
