import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/client/components/EmptyState";
import { useAppForm } from "@/client/components/form/useAppForm";
import { FormDialog } from "@/client/components/FormDialog";
import { QueryError, QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { Tabs, TabsList, TabsTrigger } from "@/client/components/ui/tabs";
import { aiTrackerQueryOptions } from "@/client/features/ai-visibility/shared";
import { CONTENT_MAX_SOURCE_CHARS } from "@/types/schemas/content";
import { useCreateContentItem } from "./queries";

type DialogProps = { projectId: string; onClose: () => void };

function CancelAndSubmit({
  formId,
  label,
  pending,
  disabled,
  onClose,
}: {
  formId: string;
  label: string;
  pending: boolean;
  disabled: boolean;
  onClose: () => void;
}) {
  return (
    <>
      <Button variant="outline" disabled={pending} onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" form={formId} pending={pending} disabled={disabled}>
        {label}
      </Button>
    </>
  );
}

export function PromptPickerDialog({ projectId, onClose }: DialogProps) {
  const create = useCreateContentItem(projectId);
  const trackerQuery = useQuery(aiTrackerQueryOptions(projectId));
  const [search, setSearch] = useState("");
  const form = useAppForm({
    defaultValues: { promptId: "" },
    onSubmit: async ({ value }) => {
      await create.mutateAsync({ origin: "prompt", promptId: value.promptId });
      onClose();
    },
  });

  return (
    <FormDialog
      title="Write for a monitored prompt"
      onClose={onClose}
      actions={
        <form.Subscribe selector={(state) => state.values.promptId}>
          {(promptId) => (
            <CancelAndSubmit
              formId="new-article-prompt"
              label="Start article"
              pending={create.isPending}
              disabled={!promptId}
              onClose={onClose}
            />
          )}
        </form.Subscribe>
      }
    >
      <QueryState
        query={trackerQuery}
        errorFallback="Could not load your prompts."
      >
        {(tracker) => {
          const prompts = tracker.prompts.filter((prompt) => !prompt.archived);
          if (prompts.length === 0) {
            return (
              <EmptyState
                variant="plain"
                title="No monitored prompts yet"
                description="Track a prompt first, then write an article that targets it."
                action={
                  <Button
                    variant="outline"
                    render={
                      <Link
                        to="/p/$projectId/ai-visibility"
                        params={{ projectId }}
                      />
                    }
                  >
                    Open AI Visibility
                  </Button>
                }
              />
            );
          }
          const needle = search.trim().toLowerCase();
          const shown = prompts.filter((prompt) =>
            prompt.text.toLowerCase().includes(needle),
          );
          return (
            <form.AppForm>
              <form.Form id="new-article-prompt" className="space-y-3">
                <Input
                  aria-label="Search prompts"
                  placeholder="Search prompts"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <form.Field name="promptId">
                  {(field) => (
                    <RadioGroup
                      aria-label="Monitored prompts"
                      value={field.state.value}
                      onValueChange={(value) =>
                        field.handleChange(String(value))
                      }
                      className="max-h-72 overflow-y-auto"
                    >
                      {shown.map((prompt) => (
                        <label
                          key={prompt.id}
                          className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm transition-colors hover:bg-muted/50 has-data-checked:border-primary has-data-checked:bg-primary/5"
                        >
                          <RadioGroupItem
                            value={prompt.id}
                            className="mt-0.5"
                          />
                          {prompt.text}
                        </label>
                      ))}
                      {shown.length === 0 && (
                        <p className="text-sm text-muted-foreground">
                          No prompts match your search.
                        </p>
                      )}
                    </RadioGroup>
                  )}
                </form.Field>
              </form.Form>
            </form.AppForm>
          );
        }}
      </QueryState>
      {create.isError && (
        <QueryError
          error={create.error}
          fallback="Could not start this article."
        />
      )}
    </FormDialog>
  );
}

export function TitleDialog({ projectId, onClose }: DialogProps) {
  const create = useCreateContentItem(projectId);
  const form = useAppForm({
    defaultValues: { title: "" },
    onSubmit: async ({ value }) => {
      await create.mutateAsync({ origin: "title", title: value.title.trim() });
      onClose();
    },
  });

  return (
    <FormDialog
      title="Write from your own title"
      onClose={onClose}
      actions={
        <form.Subscribe selector={(state) => state.values.title}>
          {(title) => (
            <CancelAndSubmit
              formId="new-article-title"
              label="Start article"
              pending={create.isPending}
              disabled={!title.trim()}
              onClose={onClose}
            />
          )}
        </form.Subscribe>
      }
    >
      <form.AppForm>
        <form.Form id="new-article-title" className="space-y-4">
          <form.AppField name="title">
            {(field) => (
              <field.TextField
                label="Article title"
                placeholder="e.g. How to choose a project management tool"
                maxLength={200}
                autoFocus
              />
            )}
          </form.AppField>
        </form.Form>
      </form.AppForm>
      {create.isError && (
        <QueryError
          error={create.error}
          fallback="Could not start this article."
        />
      )}
    </FormDialog>
  );
}

const OPTIMIZE_TABS = ["text", "url", "file"] as const;
type OptimizeTab = (typeof OPTIMIZE_TABS)[number];

const FILE_ACCEPT = ".pdf,.docx,.txt,.md,.html,.htm";

export function OptimizeDialog({ projectId, onClose }: DialogProps) {
  const create = useCreateContentItem(projectId);
  const [tab, setTab] = useState<OptimizeTab>("text");
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const form = useAppForm({
    defaultValues: { sourceText: "", sourceUrl: "" },
    onSubmit: async ({ value }) => {
      if (tab === "file") {
        if (!file) return;
        await create.mutateAsync({ origin: "optimize", file });
      } else if (tab === "url") {
        await create.mutateAsync({
          origin: "optimize",
          sourceUrl: value.sourceUrl.trim(),
        });
      } else {
        await create.mutateAsync({
          origin: "optimize",
          sourceText: value.sourceText.trim(),
        });
      }
      onClose();
    },
  });

  return (
    <FormDialog
      title="Optimize existing content"
      onClose={onClose}
      wide
      actions={
        <form.Subscribe selector={(state) => state.values}>
          {(values) => (
            <CancelAndSubmit
              formId="new-article-optimize"
              label="Start optimizing"
              pending={create.isPending}
              disabled={
                tab === "file"
                  ? !file
                  : !(
                      tab === "url" ? values.sourceUrl : values.sourceText
                    ).trim()
              }
              onClose={onClose}
            />
          )}
        </form.Subscribe>
      }
    >
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const next = OPTIMIZE_TABS.find((item) => item === value);
          if (next) setTab(next);
        }}
      >
        <TabsList aria-label="Where the article lives">
          <TabsTrigger value="text">Paste text</TabsTrigger>
          <TabsTrigger value="url">URL</TabsTrigger>
          <TabsTrigger value="file">Upload</TabsTrigger>
        </TabsList>
      </Tabs>
      <form.AppForm>
        <form.Form id="new-article-optimize" className="space-y-4">
          {tab === "text" && (
            <form.AppField name="sourceText">
              {(field) => (
                <field.TextareaField
                  label="Article text"
                  rows={10}
                  maxLength={CONTENT_MAX_SOURCE_CHARS}
                  description={`Up to ${CONTENT_MAX_SOURCE_CHARS.toLocaleString()} characters.`}
                />
              )}
            </form.AppField>
          )}
          {tab === "url" && (
            <form.AppField name="sourceUrl">
              {(field) => (
                <field.TextField
                  label="Page URL"
                  type="url"
                  placeholder="https://example.com/blog/my-article"
                />
              )}
            </form.AppField>
          )}
          {tab === "file" && (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-6 text-center text-sm">
              <p className="text-muted-foreground">
                {file ? file.name : "PDF, DOCX, TXT, MD or HTML, up to 10 MB."}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
              >
                {file ? "Choose another file" : "Choose file"}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept={FILE_ACCEPT}
                className="hidden"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
            </div>
          )}
        </form.Form>
      </form.AppForm>
      {create.isError && (
        <QueryError
          error={create.error}
          fallback="Could not start optimizing this content."
        />
      )}
    </FormDialog>
  );
}
