import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Download } from "lucide-react";
import { toast } from "sonner";
import { useAppForm } from "@/client/components/form/useAppForm";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { InsufficientCreditsError } from "@/client/features/billing/InsufficientCreditsError";
import { useCopy } from "@/client/hooks/useCopy";
import { downloadFile } from "@/client/lib/download";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import {
  generateArticle,
  saveContentVersion,
  updateContentStatus,
} from "@/serverFunctions/content";
import type { ContentItemView } from "@/types/schemas/content";
import { CheckSidebar } from "../check/CheckSidebar";
import { selectParagraph } from "../check/locateParagraph";
import { PublishDialog } from "../PublishDialog";
import {
  contentItemQueryOptions,
  contentQueryKey,
  useRequestIndexing,
} from "../queries";
import { ArticleAllowance } from "./ArticleAllowance";
import { ArticlePreview } from "./ArticlePreview";
import { GenerationFailedAlert } from "./GenerationFailedAlert";
import { OptimizeSummary } from "./OptimizeSummary";
import { countUnverified, stripUnverifiedMarks } from "./unverifiedMarks";
import { VersionHistory } from "./VersionHistory";
import { WizardFooter, type WizardStepProps } from "./WizardFooter";

export function ArticleStep({ projectId, item, onBack }: WizardStepProps) {
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const requestIndexing = useRequestIndexing(projectId);

  const generate = useMutation({
    mutationFn: () => generateArticle({ data: { projectId, itemId: item.id } }),
    meta: { errorToast: false },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: contentItemQueryOptions(projectId, item.id).queryKey,
      }),
  });
  const markReady = useMutation({
    mutationFn: () =>
      updateContentStatus({
        data: { projectId, itemId: item.id, status: "ready" },
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: contentQueryKey(projectId) }),
  });

  // Refresh the library and overview once a running generation settles.
  const status = item.generationStatus;
  const wasRunning = useRef(false);
  useEffect(() => {
    const running = status === "queued" || status === "running";
    if (wasRunning.current && !running) {
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
    }
    wasRunning.current = running;
  }, [status, projectId, queryClient]);

  // Any text, the user's own import included, is edited, checked and published
  // alike (FR-030). An optimize item always has its import, so its paid
  // revision is offered next to the editor until one exists.
  const article = item.latest;
  const isOptimize = item.origin === "optimize";
  const revised = item.versions.some((v) => v.kind === "generated");
  const generating =
    generate.isPending || status === "queued" || status === "running";
  const failed = status === "failed" && !generating;
  const offerGenerate = !article || (isOptimize && !revised);
  const generateLabel =
    isOptimize && !revised
      ? "Generate revision"
      : article
        ? "Regenerate"
        : "Generate article";

  return (
    <div className="space-y-4">
      {isOptimize && <OptimizeSummary projectId={projectId} item={item} />}
      {generating ? (
        <div className="flex items-center gap-3 rounded-lg border p-6 text-sm">
          <Spinner className="size-4" />
          Writing your article… this can take a minute.
        </div>
      ) : (
        <>
          {failed && <GenerationFailedAlert code={item.generationError} />}
          <GenerateError error={generate.error} />
          {article && (
            <>
              <ArticleEditor
                key={article.id}
                projectId={projectId}
                item={item}
                body={article.bodyMarkdown}
              />
              <VersionHistory projectId={projectId} item={item} />
            </>
          )}
          {offerGenerate && (
            <div className="space-y-3 rounded-lg border p-6">
              <p className="text-sm text-muted-foreground">
                {isOptimize
                  ? "Your text stays as you wrote it until you edit it. Optionally, we can revise your latest version against the readiness checks, keeping what already works."
                  : "We'll write the article from your brief and the selected knowledge."}
              </p>
              <Button
                variant={article ? "outline" : "default"}
                onClick={() => generate.mutate()}
              >
                {failed ? "Retry" : generateLabel}
              </Button>
              <ArticleAllowance item={item} />
            </div>
          )}
        </>
      )}
      <WizardFooter onBack={onBack}>
        {article && !generating && (
          <>
            {!offerGenerate && (
              <Button variant="outline" onClick={() => setConfirmOpen(true)}>
                {failed ? "Retry" : generateLabel}
              </Button>
            )}
            {item.status === "draft" && (
              <Button
                variant="outline"
                pending={markReady.isPending}
                onClick={() => markReady.mutate()}
              >
                Mark ready
              </Button>
            )}
            {(item.status === "published" || item.status === "tracked") && (
              <Button
                variant="outline"
                pending={requestIndexing.isPending}
                onClick={() => requestIndexing.mutate([item.id])}
              >
                Request indexing
              </Button>
            )}
            <Button onClick={() => setPublishOpen(true)}>Publish…</Button>
          </>
        )}
      </WizardFooter>
      {publishOpen && (
        <PublishDialog
          projectId={projectId}
          item={item}
          onClose={() => setPublishOpen(false)}
        />
      )}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Regenerate this article?</AlertDialogTitle>
            <AlertDialogDescription>
              This writes a new version and spends credits and one article from
              your monthly allowance. Your current version stays in the history.
            </AlertDialogDescription>
            <ArticleAllowance item={item} />
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              onClick={() => {
                setConfirmOpen(false);
                generate.mutate();
              }}
            >
              Regenerate
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function GenerateError({ error }: { error: unknown }) {
  if (!error) return null;
  const code = getErrorCode(error);
  if (code === "INSUFFICIENT_CREDITS") {
    return <InsufficientCreditsError variant="inline" />;
  }
  if (code === "ALLOWANCE_EXHAUSTED") {
    return (
      <Alert variant="warning">
        <AlertDescription>{getStandardErrorMessage(error)}</AlertDescription>
      </Alert>
    );
  }
  return (
    <p className="text-sm text-destructive">
      {getStandardErrorMessage(error, "Could not start the article.")}
    </p>
  );
}

function ArticleEditor({
  projectId,
  item,
  body,
}: {
  projectId: string;
  item: ContentItemView;
  body: string;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (bodyMarkdown: string) =>
      saveContentVersion({
        data: { projectId, itemId: item.id, bodyMarkdown },
      }),
    onSuccess: (view) => {
      queryClient.setQueryData(
        contentItemQueryOptions(projectId, item.id).queryKey,
        view,
      );
      toast.success("Saved.");
    },
  });
  // The caller keys this on the version so a new article resets the form.
  const form = useAppForm({
    defaultValues: { body },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value.body);
    },
  });
  const unverified = countUnverified(body);
  const { copy } = useCopy();
  const publishable = stripUnverifiedMarks(body);
  const [tab, setTab] = useState("preview");
  const gridRef = useRef<HTMLDivElement>(null);

  // Switch to the editor, then select the paragraph once the textarea mounts.
  const locate = (paragraph: number) => {
    setTab("edit");
    requestAnimationFrame(() => {
      const el = gridRef.current?.querySelector<HTMLTextAreaElement>(
        'textarea[name="body"]',
      );
      if (el) selectParagraph(el, paragraph);
    });
  };

  return (
    <div
      ref={gridRef}
      className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start"
    >
      <Tabs
        className="min-w-0"
        value={tab}
        onValueChange={(v) => setTab(String(v))}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="preview">Preview</TabsTrigger>
            <TabsTrigger value="edit">Edit</TabsTrigger>
          </TabsList>
          <div className="flex flex-wrap items-center gap-2">
            {unverified > 0 && (
              <span className="text-sm text-amber-700 dark:text-amber-400">
                {unverified}{" "}
                {unverified === 1 ? "passage needs" : "passages need"} a source
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void copy(publishable, "Article copied as Markdown.")
              }
            >
              <Copy data-icon="inline-start" />
              Copy
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                downloadFile(
                  publishable,
                  articleFilename(item.title),
                  "text/markdown",
                )
              }
            >
              <Download data-icon="inline-start" />
              Download
            </Button>
          </div>
        </div>
        <TabsContent value="preview" className="rounded-lg border p-4 text-sm">
          <ArticlePreview body={body} />
        </TabsContent>
        <TabsContent value="edit">
          <form.AppForm>
            <form.Form className="space-y-3">
              <form.AppField name="body">
                {(field) => (
                  <field.TextareaField
                    label="Article (Markdown)"
                    rows={24}
                    className="font-mono text-xs"
                  />
                )}
              </form.AppField>
              <form.Subscribe selector={(state) => state.values.body}>
                {(value) => (
                  <Button
                    type="submit"
                    variant="outline"
                    pending={save.isPending}
                    disabled={!value.trim() || value === body}
                  >
                    Save changes
                  </Button>
                )}
              </form.Subscribe>
            </form.Form>
          </form.AppForm>
        </TabsContent>
      </Tabs>
      <form.Subscribe selector={(state) => state.values.body}>
        {(markdown) => (
          <CheckSidebar
            projectId={projectId}
            item={item}
            markdown={markdown}
            onLocate={locate}
          />
        )}
      </form.Subscribe>
    </div>
  );
}

function articleFilename(title: string) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return `${slug || "article"}.md`;
}
