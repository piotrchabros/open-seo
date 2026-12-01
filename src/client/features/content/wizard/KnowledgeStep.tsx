import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { QueryState } from "@/client/components/QueryState";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { AddDocumentsDialog } from "@/client/features/knowledge/AddDocumentsDialog";
import { KnowledgeTable } from "@/client/features/knowledge/KnowledgeTable";
import { knowledgeListQueryOptions } from "@/client/features/knowledge/queries";
import { projectProfileQueryOptions } from "@/client/features/project-profile/ProjectProfileForm";
import { projectContextQueryKey } from "@/client/features/projects/project-context/shared";
import { getProjectContext } from "@/serverFunctions/projectContext";
import { CONTENT_SOURCE_EXCERPT_CHARS } from "@/types/schemas/content";
import {
  KNOWLEDGE_MATERIALS,
  KNOWLEDGE_MATERIAL_LABELS,
  type KnowledgeMaterial,
} from "@/types/schemas/knowledge";
import { useSaveContentStep } from "../queries";
import { WizardFooter, type WizardStepProps } from "./WizardFooter";

/** What the article is told about the business, apart from the documents. */
function BrandInputCard({ projectId }: { projectId: string }) {
  const contextQuery = useQuery({
    queryKey: projectContextQueryKey(projectId),
    queryFn: () => getProjectContext({ data: { projectId } }),
  });
  const profileQuery = useQuery(projectProfileQueryOptions(projectId));

  const overview = contextQuery.data?.sections
    .find((section) => section.key === "business_overview")
    ?.content.trim();
  const legalName = profileQuery.data?.legalName?.trim();

  return (
    <div className="rounded-lg border p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">Brand input</h3>
          <p className="text-xs text-muted-foreground">
            The company description and name every article is written from.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          render={
            <Link
              to="/p/$projectId/knowledge"
              params={{ projectId }}
              search={{ tab: "profile" }}
            />
          }
        >
          Edit
        </Button>
      </div>
      <dl className="mt-3 space-y-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Company name</dt>
          <dd>{legalName || "Not set"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Business overview</dt>
          <dd className="line-clamp-3 whitespace-pre-wrap">
            {overview || "Not set"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function CoverageSummary({ covered }: { covered: Set<KnowledgeMaterial> }) {
  return (
    <div className="rounded-lg border p-4">
      <h3 className="text-sm font-medium">
        Coverage {covered.size}/{KNOWLEDGE_MATERIALS.length}
      </h3>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {KNOWLEDGE_MATERIALS.map((m) => (
          <li
            key={m}
            className={`flex items-center gap-1 ${
              covered.has(m) ? "" : "text-muted-foreground"
            }`}
          >
            {covered.has(m) ? (
              <Check className="size-3.5 text-success" />
            ) : (
              <X className="size-3.5" />
            )}
            {KNOWLEDGE_MATERIAL_LABELS[m]}
          </li>
        ))}
      </ul>
      {covered.size < KNOWLEDGE_MATERIALS.length && (
        <p className="mt-2 text-xs text-muted-foreground">
          Articles with missing material stay general instead of making things
          up. Add documents to cover the gaps.
        </p>
      )}
    </div>
  );
}

/** Step 2: choose the documents the article is allowed to draw on. */
export function KnowledgeStep({
  projectId,
  item,
  onBack,
  onNext,
}: WizardStepProps) {
  const listQuery = useQuery(knowledgeListQueryOptions(projectId, "all"));
  const save = useSaveContentStep(projectId, item.id);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState(
    () =>
      new Set(
        item.sources.flatMap((source) =>
          source.documentId ? [source.documentId] : [],
        ),
      ),
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Choose your knowledge</h2>
        <p className="text-sm text-muted-foreground">
          The article only cites the documents you select here. You can also
          continue without any.
        </p>
      </div>
      <BrandInputCard projectId={projectId} />
      <QueryState
        query={listQuery}
        errorFallback="Couldn't load your knowledge documents."
      >
        {(list) => {
          const chosen = list.documents.filter((doc) => selected.has(doc.id));
          const used = chosen.reduce(
            (sum, doc) =>
              sum + Math.min(doc.charCount, CONTENT_SOURCE_EXCERPT_CHARS),
            0,
          );
          const limit = item.knowledgeBudget.limit;
          const overLimit = limit !== null && used > limit;
          const covered = new Set(chosen.flatMap((doc) => doc.coverage));

          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Badge variant={overLimit ? "destructive" : "secondary"}>
                  {used.toLocaleString()}
                  {limit !== null && ` / ${limit.toLocaleString()}`} characters
                  selected
                </Badge>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={list.catalogs.length === 0}
                  onClick={() => setAdding(true)}
                >
                  <Plus className="size-4" /> Add documents
                </Button>
              </div>
              {overLimit && (
                <Alert variant="warning">
                  <AlertDescription>
                    These documents are over your knowledge limit. Deselect some
                    to continue.
                  </AlertDescription>
                </Alert>
              )}
              <KnowledgeTable
                documents={list.documents}
                base="all"
                taggingAvailable={list.taggingAvailable}
                selection={{ selected, onSelectedChange: setSelected }}
              />
              <CoverageSummary covered={covered} />
              <AddDocumentsDialog
                projectId={projectId}
                catalogs={list.catalogs}
                usage={list.usage}
                open={adding}
                onOpenChange={setAdding}
              />
              <WizardFooter onBack={onBack}>
                <Button
                  disabled={overLimit || save.isPending}
                  onClick={() =>
                    save.mutate(
                      { step: "knowledge", documentIds: [...selected] },
                      { onSuccess: onNext },
                    )
                  }
                >
                  Next
                </Button>
              </WizardFooter>
            </>
          );
        }}
      </QueryState>
    </div>
  );
}
