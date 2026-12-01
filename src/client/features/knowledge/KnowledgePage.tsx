import { useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/client/components/PageHeader";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { projectProfileQueryOptions } from "@/client/features/project-profile/ProjectProfileForm";
import { projectContextQueryKey } from "@/client/features/projects/project-context/shared";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import {
  createCatalog,
  createCatalogsFromTopics,
  deleteItems,
  moveCatalog,
  renameCatalog,
  restoreItems,
  retryKnowledgeTagging,
} from "@/serverFunctions/knowledge";
import { getProjectContext } from "@/serverFunctions/projectContext";
import {
  KNOWLEDGE_MATERIALS,
  knowledgeSearchSchema,
  type KnowledgeBase,
  type KnowledgeCatalogView,
} from "@/types/schemas/knowledge";
import type { z } from "zod";
import { AddDocumentsDialog } from "./AddDocumentsDialog";
import { CompanyProfileTab } from "./CompanyProfileTab";
import { KnowledgeSetupBanner } from "./KnowledgeSetupBanner";
import { KnowledgeTable } from "./KnowledgeTable";
import { KnowledgeTree, type KnowledgeTreeSelection } from "./KnowledgeTree";
import { knowledgeListQueryOptions, knowledgeQueryKey } from "./queries";

type KnowledgeTab = z.infer<typeof knowledgeSearchSchema>["tab"];

/** The selected catalog and every catalog nested under it. */
function subtreeIds(catalogs: KnowledgeCatalogView[], rootId: string) {
  const ids = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const catalog of catalogs) {
      if (
        catalog.parentId &&
        ids.has(catalog.parentId) &&
        !ids.has(catalog.id)
      ) {
        ids.add(catalog.id);
        grew = true;
      }
    }
  }
  return ids;
}

export function KnowledgePage({
  projectId,
  tab,
  onTabChange,
}: {
  projectId: string;
  tab: KnowledgeTab;
  onTabChange: (tab: KnowledgeTab) => void;
}) {
  const queryClient = useQueryClient();
  const [selection, setSelection] = useState<KnowledgeTreeSelection>({
    base: "all",
  });
  const [adding, setAdding] = useState(false);

  const listQuery = useQuery({
    ...knowledgeListQueryOptions(projectId, selection.base),
    placeholderData: keepPreviousData,
  });
  const profileQuery = useQuery(projectProfileQueryOptions(projectId));
  const contextQuery = useQuery({
    queryKey: projectContextQueryKey(projectId),
    queryFn: () => getProjectContext({ data: { projectId } }),
  });

  const profileComplete =
    Boolean(profileQuery.data?.legalName) &&
    Boolean(
      contextQuery.data?.sections
        .find((section) => section.key === "business_overview")
        ?.content.trim(),
    );

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: knowledgeQueryKey(projectId) });
  const onError = (error: unknown) =>
    toast.error(getStandardErrorMessage(error));

  const createMutation = useMutation({
    mutationFn: (input: {
      base: KnowledgeBase;
      name: string;
      parentId?: string;
    }) => createCatalog({ data: { projectId, ...input } }),
    onSuccess: invalidate,
    onError,
  });
  const renameMutation = useMutation({
    mutationFn: (input: { catalogId: string; name: string }) =>
      renameCatalog({ data: { projectId, ...input } }),
    onSuccess: invalidate,
    onError,
  });
  const moveMutation = useMutation({
    mutationFn: (input: { catalogId: string; targetBase: KnowledgeBase }) =>
      moveCatalog({ data: { projectId, ...input } }),
    onSuccess: invalidate,
    onError,
  });
  const deleteMutation = useMutation({
    mutationFn: (input: { catalogIds?: string[]; documentIds?: string[] }) =>
      deleteItems({ data: { projectId, ...input } }),
    onSuccess: () => {
      toast.success("Moved to trash");
      return invalidate();
    },
    onError,
  });
  const restoreMutation = useMutation({
    mutationFn: (input: { catalogIds: string[]; documentIds: string[] }) =>
      restoreItems({ data: { projectId, ...input } }),
    onSuccess: () => {
      toast.success("Restored");
      return invalidate();
    },
    onError: (error) => {
      if (getErrorCode(error) !== "ALLOWANCE_EXHAUSTED") return onError(error);
      const limit = listQuery.data?.usage.limit;
      toast.error(
        limit == null
          ? "The knowledge base is full."
          : `Restoring this would pass the ${limit.toLocaleString()} character limit of your plan. Delete documents to free up space.`,
      );
    },
  });
  const retryMutation = useMutation({
    mutationFn: (documentId: string) =>
      retryKnowledgeTagging({ data: { projectId, documentId } }),
    onSuccess: invalidate,
    onError,
  });
  const topicsMutation = useMutation({
    mutationFn: () => createCatalogsFromTopics({ data: { projectId } }),
    onSuccess: ({ created }) => {
      toast.success(
        created.length > 0
          ? `Created ${created.length} catalogs`
          : "No new catalogs to create",
      );
      return invalidate();
    },
    onError,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge"
        description="The documents AI tools draw on when they write about your company."
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const parsed = knowledgeSearchSchema.shape.tab.safeParse(value);
          if (parsed.success) onTabChange(parsed.data);
        }}
        className="gap-4"
      >
        <TabsList aria-label="Knowledge" className="h-9">
          <TabsTrigger value="folders" className="px-3">
            Folders
          </TabsTrigger>
          <TabsTrigger value="profile" className="px-3">
            Company profile
          </TabsTrigger>
        </TabsList>
        <TabsContent value="folders">
          <QueryState
            query={listQuery}
            errorFallback="Couldn't load the knowledge base."
          >
            {(list) => {
              const inSelection = selection.catalogId
                ? subtreeIds(list.catalogs, selection.catalogId)
                : null;
              const documents = inSelection
                ? list.documents.filter((doc) => inSelection.has(doc.catalogId))
                : list.documents;
              return (
                <div className="space-y-4">
                  <KnowledgeSetupBanner
                    profileComplete={profileComplete}
                    catalogCount={list.catalogs.length}
                    coveredCatalogCount={
                      list.catalogs.filter(
                        (c) => c.coverage.length === KNOWLEDGE_MATERIALS.length,
                      ).length
                    }
                    onOpenProfile={() => onTabChange("profile")}
                    onCreateCatalogs={() => topicsMutation.mutate()}
                    creatingCatalogs={topicsMutation.isPending}
                  />
                  <div className="grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
                    <KnowledgeTree
                      catalogs={list.catalogs}
                      selection={selection}
                      onSelect={setSelection}
                      onMove={(catalogId, targetBase) => {
                        if (selection.catalogId === catalogId) {
                          setSelection({ base: targetBase, catalogId });
                        }
                        moveMutation.mutate({ catalogId, targetBase });
                      }}
                      onRename={(catalogId, name) =>
                        renameMutation.mutate({ catalogId, name })
                      }
                      onDelete={(catalogId) => {
                        if (selection.catalogId === catalogId) {
                          setSelection({ base: selection.base });
                        }
                        deleteMutation.mutate({ catalogIds: [catalogId] });
                      }}
                      onCreate={(base, name, parentId) =>
                        createMutation.mutate({ base, name, parentId })
                      }
                    />
                    <div className="min-w-0 space-y-3">
                      <div className="flex justify-end">
                        <Button
                          size="sm"
                          disabled={list.catalogs.length === 0}
                          onClick={() => setAdding(true)}
                        >
                          <Plus className="size-4" />
                          Add documents
                        </Button>
                      </div>
                      <KnowledgeTable
                        documents={documents}
                        trashedCatalogs={list.trashedCatalogs}
                        base={selection.base}
                        taggingAvailable={list.taggingAvailable}
                        onDelete={deleteMutation.mutate}
                        onRestore={restoreMutation.mutate}
                        onRetry={retryMutation.mutate}
                      />
                    </div>
                  </div>
                  <AddDocumentsDialog
                    projectId={projectId}
                    catalogs={list.catalogs}
                    defaultCatalogId={selection.catalogId}
                    usage={list.usage}
                    open={adding}
                    onOpenChange={setAdding}
                  />
                </div>
              );
            }}
          </QueryState>
        </TabsContent>
        <TabsContent value="profile">
          <CompanyProfileTab projectId={projectId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
