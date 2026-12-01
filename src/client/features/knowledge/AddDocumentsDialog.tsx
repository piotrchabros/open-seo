import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Field, FieldLabel } from "@/client/components/ui/field";
import { Input } from "@/client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import { Textarea } from "@/client/components/ui/textarea";
import { knowledgeQueryKey } from "@/client/features/knowledge/queries";
import {
  getErrorCode,
  getStandardErrorMessage,
} from "@/client/lib/error-messages";
import {
  addKnowledgeText,
  addKnowledgeUrl,
  uploadKnowledgeDocument,
} from "@/serverFunctions/knowledge";
import {
  KNOWLEDGE_MAX_DOCUMENT_CHARS,
  KNOWLEDGE_MAX_FILE_BYTES,
  knowledgeFileType,
  type KnowledgeCatalogView,
} from "@/types/schemas/knowledge";

const ACCEPT = ".pdf,.docx,.txt,.md,.html,.htm";
const MAX_MB = KNOWLEDGE_MAX_FILE_BYTES / (1024 * 1024);

type Tab = "file" | "text" | "url";

function isTab(value: unknown): value is Tab {
  return value === "file" || value === "text" || value === "url";
}

/** Adds documents to a catalog from files, pasted text or a web page. */
export function AddDocumentsDialog({
  projectId,
  catalogs,
  defaultCatalogId,
  usage,
  open,
  onOpenChange,
}: {
  projectId: string;
  catalogs: KnowledgeCatalogView[];
  defaultCatalogId?: string;
  usage: { chars: number; limit: number | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>("file");
  const [catalogId, setCatalogId] = useState(
    defaultCatalogId ?? catalogs[0]?.id ?? "",
  );
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [textName, setTextName] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [urlName, setUrlName] = useState("");

  const selectedCatalog = catalogs.find((catalog) => catalog.id === catalogId);
  const catalogItems = catalogs.map((catalog) => ({
    value: catalog.id,
    label: catalog.name,
  }));

  const submit = useMutation({
    mutationFn: async () => {
      if (tab === "file") {
        for (const file of files) {
          const data = new FormData();
          data.append("projectId", projectId);
          data.append("catalogId", catalogId);
          data.append("file", file);
          await uploadKnowledgeDocument({ data });
        }
      } else if (tab === "text") {
        await addKnowledgeText({
          data: { projectId, catalogId, name: textName.trim(), text },
        });
      } else {
        await addKnowledgeUrl({
          data: {
            projectId,
            catalogId,
            url: url.trim(),
            name: urlName.trim() || undefined,
          },
        });
      }
    },
    onSuccess: () => {
      toast.success("Added to your knowledge base");
      setFiles([]);
      setTextName("");
      setText("");
      setUrl("");
      setUrlName("");
      onOpenChange(false);
    },
    onError: (error) => {
      const code = getErrorCode(error);
      if (code === "ALLOWANCE_EXHAUSTED") {
        toast.error(
          usage.limit == null
            ? "The knowledge base is full."
            : `You've reached the ${usage.limit.toLocaleString()} character limit for your knowledge base. Delete documents to free up space.`,
        );
      } else if (code === "CONFLICT" || code === "VALIDATION_ERROR") {
        // The server message says which name or field clashed.
        toast.error(
          error instanceof Error && !isCode(error.message)
            ? error.message
            : getStandardErrorMessage(error),
        );
      } else {
        toast.error(getStandardErrorMessage(error));
      }
    },
    // Documents added before a mid-batch failure should still show up.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: knowledgeQueryKey(projectId) }),
  });

  const addFiles = (incoming: FileList | File[]) => {
    const accepted: File[] = [];
    const problems: string[] = [];
    for (const file of incoming) {
      if (!knowledgeFileType(file.name)) {
        problems.push(`${file.name}: unsupported file type`);
      } else if (file.size > KNOWLEDGE_MAX_FILE_BYTES) {
        problems.push(`${file.name}: larger than ${MAX_MB} MB`);
      } else {
        accepted.push(file);
      }
    }
    setFileError(problems.length > 0 ? problems.join(". ") : null);
    setFiles((prev) => [...prev, ...accepted]);
  };

  const ready =
    catalogId !== "" &&
    (tab === "file"
      ? files.length > 0
      : tab === "text"
        ? textName.trim() !== "" && text.trim() !== ""
        : url.trim() !== "");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add documents</DialogTitle>
        </DialogHeader>
        {catalogs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Create a catalog first. Documents are added to a catalog.
          </p>
        ) : (
          <div className="space-y-4">
            <Field>
              <FieldLabel>Catalog</FieldLabel>
              <Select
                items={catalogItems}
                value={catalogId}
                onValueChange={(value) => {
                  if (value != null) setCatalogId(value);
                }}
              >
                <SelectTrigger className="w-full" aria-label="Catalog">
                  <SelectValue>{selectedCatalog?.name}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {catalogs.map((catalog) => (
                    <SelectItem key={catalog.id} value={catalog.id}>
                      {catalog.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Tabs
              value={tab}
              onValueChange={(value) => {
                if (isTab(value)) setTab(value);
              }}
            >
              <TabsList>
                <TabsTrigger value="file">File</TabsTrigger>
                <TabsTrigger value="text">Text</TabsTrigger>
                <TabsTrigger value="url">URL</TabsTrigger>
              </TabsList>
              <TabsContent value="file" className="space-y-2 pt-3">
                <div
                  className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-6 text-center text-sm"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    addFiles(event.dataTransfer.files);
                  }}
                >
                  <p className="text-muted-foreground">Drop files here, or</p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Choose files
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={ACCEPT}
                    className="hidden"
                    onChange={(event) => {
                      if (event.target.files) addFiles(event.target.files);
                      event.target.value = "";
                    }}
                  />
                </div>
                {fileError && (
                  <p className="text-sm text-destructive">{fileError}</p>
                )}
                {files.length > 0 && (
                  <ul className="space-y-1 text-sm">
                    {files.map((file, index) => (
                      <li
                        key={`${file.name}-${index}`}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{file.name}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setFiles((prev) =>
                              prev.filter((_, i) => i !== index),
                            )
                          }
                        >
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>
              <TabsContent value="text" className="space-y-3 pt-3">
                <Field>
                  <FieldLabel htmlFor="knowledge-text-name">Name</FieldLabel>
                  <Input
                    id="knowledge-text-name"
                    maxLength={200}
                    value={textName}
                    onChange={(event) => setTextName(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="knowledge-text-body">Text</FieldLabel>
                  <Textarea
                    id="knowledge-text-body"
                    rows={8}
                    maxLength={KNOWLEDGE_MAX_DOCUMENT_CHARS}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                  />
                </Field>
              </TabsContent>
              <TabsContent value="url" className="space-y-3 pt-3">
                <Field>
                  <FieldLabel htmlFor="knowledge-url">Page URL</FieldLabel>
                  <Input
                    id="knowledge-url"
                    type="url"
                    placeholder="https://example.com/about"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="knowledge-url-name">
                    Name (optional)
                  </FieldLabel>
                  <Input
                    id="knowledge-url-name"
                    maxLength={200}
                    value={urlName}
                    onChange={(event) => setUrlName(event.target.value)}
                  />
                </Field>
              </TabsContent>
            </Tabs>
            <div className="space-y-0.5 text-xs text-muted-foreground">
              <p>
                Up to {MAX_MB} MB per file. PDF, DOCX, TXT, Markdown and HTML.
                Each document can hold up to{" "}
                {KNOWLEDGE_MAX_DOCUMENT_CHARS.toLocaleString()} characters.
              </p>
              {usage.limit != null && (
                <p>
                  {usage.chars.toLocaleString()} of{" "}
                  {usage.limit.toLocaleString()} characters used
                </p>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {catalogs.length > 0 && (
            <Button
              disabled={!ready || submit.isPending}
              onClick={() => submit.mutate()}
            >
              {submit.isPending ? "Adding..." : "Add"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// getStandardErrorMessage already maps bare error codes; only a custom server
// message is worth showing verbatim.
function isCode(message: string) {
  return /^[A-Z_]+$/.test(message);
}
