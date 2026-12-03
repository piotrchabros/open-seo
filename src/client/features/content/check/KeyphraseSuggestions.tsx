import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import type { ContentItemView } from "@/types/schemas/content";
import { useSaveSeo } from "./useSaveSeo";

export function KeyphraseSuggestions({
  projectId,
  item,
}: {
  projectId: string;
  item: ContentItemView;
}) {
  const save = useSaveSeo(projectId, item.id);
  if (
    item.origin !== "optimize" ||
    item.seo.focusKeyphrase ||
    item.keyphraseSuggestions.length === 0
  ) {
    return null;
  }

  return (
    <Alert variant="info">
      <AlertTitle>Set a focus keyphrase</AlertTitle>
      <AlertDescription>
        These keywords from your project already appear in the page. Pick one to
        check the page against it.
      </AlertDescription>
      <div className="mt-2 flex flex-wrap gap-2">
        {item.keyphraseSuggestions.map((s) => (
          <Button
            key={s}
            size="sm"
            variant="outline"
            disabled={save.isPending}
            onClick={() => save.mutate({ focusKeyphrase: s })}
          >
            {s}
          </Button>
        ))}
      </div>
    </Alert>
  );
}
