import type { ContentItemView } from "@/types/schemas/content";
import { CheckPanel } from "./CheckPanel";
import { KeyphraseSuggestions } from "./KeyphraseSuggestions";
import { SeoFields } from "./SeoFields";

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
  return (
    <div className="space-y-4">
      <KeyphraseSuggestions projectId={projectId} item={item} />
      {/* Keyed on the saved values so the form resets after a save. */}
      <SeoFields
        key={JSON.stringify([
          s.focusKeyphrase,
          s.synonyms,
          s.seoTitle,
          s.metaDescription,
          s.slug,
        ])}
        projectId={projectId}
        item={item}
      />
      <CheckPanel item={item} markdown={markdown} onLocate={onLocate} />
    </div>
  );
}
