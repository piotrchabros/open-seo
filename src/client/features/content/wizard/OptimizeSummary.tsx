import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/client/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/client/components/ui/collapsible";
import { READINESS_CHECK_LABELS } from "@/types/schemas/readiness";
import type { ContentItemView } from "@/types/schemas/content";

/** Readiness checks passing before and after an optimize revision, and what changed. */
export function OptimizeSummary({
  projectId,
  item,
}: {
  projectId: string;
  item: ContentItemView;
}) {
  const { readiness, changes } = item;
  if (!readiness) return null;
  const { before, after } = readiness;

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="text-sm font-semibold">
        Article checks (Structure, Style): {before.passed}/{before.applicable}
        {after && ` → ${after.passed}/${after.applicable}`} pass
      </h3>
      <p className="text-xs text-muted-foreground">
        Schema, crawl and authority checks need the live page.
        {item.publicationUrl && (
          <>
            {" "}
            <Link
              to="/p/$projectId/readiness"
              params={{ projectId }}
              search={{ url: item.publicationUrl }}
              className="underline"
            >
              Check the live page
            </Link>
          </>
        )}
      </p>
      {changes.length > 0 && (
        <ul className="space-y-3">
          {changes.map((change) => (
            <li key={change.id} className="space-y-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span>{change.summary}</span>
                {change.check && (
                  <Badge
                    variant="secondary"
                    render={
                      <Link
                        to="/p/$projectId/readiness"
                        params={{ projectId }}
                      />
                    }
                  >
                    {READINESS_CHECK_LABELS[change.check]}
                  </Badge>
                )}
              </div>
              {(change.beforeText || change.afterText) && (
                <Collapsible>
                  <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    <ChevronDown className="size-3.5" /> Show before and after
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-2 grid gap-2 sm:grid-cols-2">
                    <ChangeText label="Before" text={change.beforeText} />
                    <ChangeText label="After" text={change.afterText} />
                  </CollapsibleContent>
                </Collapsible>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ChangeText({ label, text }: { label: string; text: string | null }) {
  return (
    <div className="rounded-md bg-muted/50 p-2 text-xs">
      <p className="mb-1 font-medium text-muted-foreground">{label}</p>
      <p className="whitespace-pre-wrap">{text ?? "—"}</p>
    </div>
  );
}
