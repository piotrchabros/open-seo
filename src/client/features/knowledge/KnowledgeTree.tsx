import { useId, useState, type DragEvent } from "react";
import { Folder, Layers, Plus, Share2, Trash2, Briefcase } from "lucide-react";
import { cn } from "cn";
import { FormDialog } from "@/client/components/FormDialog";
import { RowActionsMenu } from "@/client/components/RowActionsMenu";
import { Button } from "@/client/components/ui/button";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/client/components/ui/field";
import { Input } from "@/client/components/ui/input";
import {
  KNOWLEDGE_MATERIALS,
  KNOWLEDGE_MATERIAL_LABELS,
  type KnowledgeBase,
  type KnowledgeCatalogView,
  type KnowledgeListBase,
} from "@/types/schemas/knowledge";

export type KnowledgeTreeSelection = {
  base: KnowledgeListBase;
  catalogId?: string;
};

const DRAG_TYPE = "application/x-knowledge-catalog";

const BASE_NODES: {
  base: KnowledgeListBase;
  label: string;
  icon: typeof Folder;
}[] = [
  { base: "all", label: "Whole base", icon: Layers },
  { base: "project", label: "Project base", icon: Briefcase },
  { base: "shared", label: "Shared base", icon: Share2 },
  { base: "trash", label: "Trash", icon: Trash2 },
];

type NameDialog =
  | { mode: "create"; base: KnowledgeBase; parentId?: string }
  | { mode: "rename"; catalog: KnowledgeCatalogView };

function coverageTitle(catalog: KnowledgeCatalogView) {
  return KNOWLEDGE_MATERIALS.map(
    (m) =>
      `${catalog.coverage.includes(m) ? "✓" : "✗"} ${KNOWLEDGE_MATERIAL_LABELS[m]}`,
  ).join("\n");
}

/** The catalog tree beside the knowledge table: the four bases and their catalogs. */
export function KnowledgeTree({
  catalogs,
  selection,
  onSelect,
  onMove,
  onRename,
  onDelete,
  onCreate,
}: {
  catalogs: KnowledgeCatalogView[];
  selection: KnowledgeTreeSelection;
  onSelect: (selection: KnowledgeTreeSelection) => void;
  onMove: (catalogId: string, targetBase: KnowledgeBase) => void;
  onRename: (catalogId: string, name: string) => void;
  onDelete: (catalogId: string) => void;
  onCreate: (base: KnowledgeBase, name: string, parentId?: string) => void;
}) {
  const [dialog, setDialog] = useState<NameDialog | null>(null);
  const [dropTarget, setDropTarget] = useState<KnowledgeBase | null>(null);

  const dropProps = (base: KnowledgeListBase) => {
    if (base !== "project" && base !== "shared") return {};
    return {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        setDropTarget(base);
      },
      onDragLeave: () => setDropTarget(null),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setDropTarget(null);
        const id = event.dataTransfer.getData(DRAG_TYPE);
        const catalog = catalogs.find((c) => c.id === id);
        if (catalog && catalog.base !== base) onMove(catalog.id, base);
      },
    };
  };

  const renderCatalogs = (
    base: KnowledgeBase,
    parentId: string | null,
    depth: number,
  ) => {
    const children = catalogs.filter(
      (c) => c.base === base && c.parentId === parentId,
    );
    if (children.length === 0) return null;
    return (
      <ul>
        {children.map((catalog) => (
          <li key={catalog.id}>
            <CatalogRow
              catalog={catalog}
              depth={depth}
              active={selection.catalogId === catalog.id}
              onSelect={() =>
                onSelect({ base: catalog.base, catalogId: catalog.id })
              }
              onMove={() =>
                onMove(
                  catalog.id,
                  catalog.base === "project" ? "shared" : "project",
                )
              }
              onAddChild={() =>
                setDialog({
                  mode: "create",
                  base: catalog.base,
                  parentId: catalog.id,
                })
              }
              onRename={() => setDialog({ mode: "rename", catalog })}
              onDelete={() => onDelete(catalog.id)}
            />
            {renderCatalogs(base, catalog.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <nav aria-label="Knowledge catalogs" className="space-y-1 text-sm">
      {BASE_NODES.map(({ base, label, icon: Icon }) => (
        <div key={base}>
          <div
            className={cn(
              "group flex items-center gap-1 rounded-md pr-1",
              selection.base === base && !selection.catalogId && "bg-muted",
              dropTarget === base && "ring-2 ring-primary",
            )}
            {...dropProps(base)}
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left font-medium"
              aria-current={
                selection.base === base && !selection.catalogId
                  ? "true"
                  : undefined
              }
              onClick={() => onSelect({ base })}
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{label}</span>
            </button>
            {base === "project" || base === "shared" ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`New catalog in ${label}`}
                onClick={() => setDialog({ mode: "create", base })}
              >
                <Plus />
              </Button>
            ) : null}
          </div>
          {base === "project" || base === "shared"
            ? renderCatalogs(base, null, 1)
            : null}
        </div>
      ))}
      {dialog ? (
        <CatalogNameDialog
          title={dialog.mode === "rename" ? "Rename catalog" : "New catalog"}
          submitLabel={dialog.mode === "rename" ? "Rename" : "Create"}
          initialName={dialog.mode === "rename" ? dialog.catalog.name : ""}
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            if (dialog.mode === "rename") onRename(dialog.catalog.id, name);
            else onCreate(dialog.base, name, dialog.parentId);
            setDialog(null);
          }}
        />
      ) : null}
    </nav>
  );
}

function CatalogRow({
  catalog,
  depth,
  active,
  onSelect,
  onMove,
  onAddChild,
  onRename,
  onDelete,
}: {
  catalog: KnowledgeCatalogView;
  depth: number;
  active: boolean;
  onSelect: () => void;
  onMove: () => void;
  onAddChild: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, catalog.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className={cn(
        "flex items-center gap-1 rounded-md pr-1",
        active && "bg-muted",
      )}
      style={{ paddingLeft: `${depth * 12}px` }}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left"
        aria-current={active ? "true" : undefined}
        onClick={onSelect}
      >
        <Folder className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{catalog.name}</span>
        <span
          className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums"
          title={coverageTitle(catalog)}
        >
          {catalog.coverage.length}/{KNOWLEDGE_MATERIALS.length}
        </span>
      </button>
      <RowActionsMenu label={`Actions for ${catalog.name}`}>
        <DropdownMenuItem onClick={onMove}>
          {catalog.base === "project"
            ? "Move to shared"
            : "Move to project base"}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onAddChild}>New subcatalog</DropdownMenuItem>
        <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          Delete
        </DropdownMenuItem>
      </RowActionsMenu>
    </div>
  );
}

function CatalogNameDialog({
  title,
  submitLabel,
  initialName,
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  initialName: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const formId = useId();
  const inputId = useId();
  const [name, setName] = useState(initialName);
  const next = name.trim();
  return (
    <FormDialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={!next || next === initialName}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(next);
        }}
      >
        <Field>
          <FieldLabel htmlFor={inputId}>Catalog name</FieldLabel>
          <Input
            id={inputId}
            autoFocus
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
    </FormDialog>
  );
}
