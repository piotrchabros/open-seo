import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import { Field, FieldLabel } from "@/client/components/ui/field";
import { Textarea } from "@/client/components/ui/textarea";
import { ProjectProfileForm } from "@/client/features/project-profile/ProjectProfileForm";
import {
  projectContextQueryKey,
  useContextUpdate,
  type ProjectContextData,
} from "@/client/features/projects/project-context/shared";
import { getProjectContext } from "@/serverFunctions/projectContext";
import {
  PROJECT_CONTEXT_SECTION_LABELS,
  PROSE_MAX_CHARS,
} from "@/types/schemas/projectContext";

const SECTIONS = ["business_overview", "positioning"] as const;

/** The company description the knowledge base builds on, then the business profile. */
export function CompanyProfileTab({ projectId }: { projectId: string }) {
  const contextQuery = useQuery({
    queryKey: projectContextQueryKey(projectId),
    queryFn: () => getProjectContext({ data: { projectId } }),
  });

  return (
    <div className="space-y-8">
      <QueryState
        query={contextQuery}
        errorFallback="Couldn't load the company description."
      >
        {(context) => (
          <DescriptionForm projectId={projectId} sections={context.sections} />
        )}
      </QueryState>
      <ProjectProfileForm projectId={projectId} />
    </div>
  );
}

function DescriptionForm({
  projectId,
  sections,
}: {
  projectId: string;
  sections: ProjectContextData["sections"];
}) {
  const update = useContextUpdate(projectId);
  // Only touched fields are pinned locally; the rest render from the query.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const stored = (key: string) =>
    sections.find((section) => section.key === key)?.content ?? "";
  const draftOf = (key: string) => drafts[key] ?? stored(key);
  const changed = SECTIONS.filter((key) => draftOf(key).trim() !== stored(key));

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (update.isPending || changed.length === 0) return;
        update.mutate(
          changed.map((key) => ({
            section: key,
            content: draftOf(key).trim(),
          })),
          { onSuccess: () => setDrafts({}) },
        );
      }}
    >
      {SECTIONS.map((key) => (
        <Field key={key}>
          <FieldLabel htmlFor={`knowledge-${key}`}>
            {PROJECT_CONTEXT_SECTION_LABELS[key]}
          </FieldLabel>
          <Textarea
            id={`knowledge-${key}`}
            rows={5}
            maxLength={PROSE_MAX_CHARS}
            value={draftOf(key)}
            onChange={(event) =>
              setDrafts((prev) => ({ ...prev, [key]: event.target.value }))
            }
          />
        </Field>
      ))}
      <Button type="submit" disabled={update.isPending || changed.length === 0}>
        {update.isPending ? "Saving..." : "Save description"}
      </Button>
    </form>
  );
}
