import { z } from "zod";
import { AppError } from "@/server/lib/errors";
import { KnowledgeService } from "@/server/features/knowledge/services/KnowledgeService";
import { buildProjectMeta } from "@/server/mcp/context";
import { mcpResponse } from "@/server/mcp/formatters";
import { optionalMetaOutputSchema } from "@/server/mcp/output-schemas";
import { withMcpProjectAuth } from "@/server/mcp/project-auth";
import { projectIdSchema } from "@/server/mcp/schemas";
import { formatMcpTable, truncatedCell } from "@/server/mcp/table";
import {
  createCatalogSchema,
  KNOWLEDGE_BASES,
  KNOWLEDGE_MATERIALS,
  knowledgeDocumentNameSchema,
  knowledgeListBaseSchema,
  knowledgeTextSchema,
  knowledgeUrlSchema,
} from "@/types/schemas/knowledge";

// Orgs can hold thousands of documents; cap the listing so the response stays small.
const MAX_DOCUMENT_ROWS = 100;

const knowledgePath = (projectId: string) => `/p/${projectId}/knowledge`;

// ─── list_knowledge ──────────────────────────────────────────────────────────

const listInputSchema = {
  projectId: projectIdSchema,
  base: knowledgeListBaseSchema
    .optional()
    .describe(
      '"project" (this project only), "shared" (organization-wide), "all" (default) or "trash".',
    ),
  catalogId: z
    .string()
    .min(1)
    .optional()
    .describe("Only show this catalog and its documents."),
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe("Filter catalogs and documents by name."),
} as const;

type ListArgs = z.infer<z.ZodObject<typeof listInputSchema>>;

export const listKnowledgeTool = {
  name: "list_knowledge",
  config: {
    title: "List knowledge",
    description:
      "List the project's knowledge base: catalogs and documents with processing status, size and which of the five material types (hard numbers, case studies, service scope & audience, source URLs, differentiators) each covers, plus character usage against the plan limit. Use it to find a catalogId for add_knowledge_document or to check whether a document has finished processing.",
    inputSchema: listInputSchema,
    outputSchema: z.looseObject({
      catalogs: z.array(
        z.looseObject({
          id: z.string(),
          name: z.string(),
          base: z.string(),
          coverage: z.array(z.string()),
        }),
      ),
      documents: z.array(
        z.looseObject({
          id: z.string(),
          name: z.string(),
          catalogId: z.string(),
          charCount: z.number(),
          status: z.string(),
          coverage: z.array(z.string()),
        }),
      ),
      documentsOmitted: z.number(),
      usage: z.looseObject({ chars: z.number(), limit: z.number().nullable() }),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: ListArgs, context) => {
    const base = args.base ?? "all";
    const result = await KnowledgeService.list({
      organizationId: context.billing.organizationId,
      projectId: args.projectId,
      base,
      catalogId: args.catalogId,
      q: args.q,
    });
    const documents = result.documents.slice(0, MAX_DOCUMENT_ROWS);
    const omitted = result.documents.length - documents.length;
    const total = KNOWLEDGE_MATERIALS.length;
    const needle = args.q?.trim().toLowerCase();
    const catalogs = (
      base === "trash" ? result.trashedCatalogs : result.catalogs
    ).filter(
      (c) =>
        (base === "all" || base === "trash" || c.base === base) &&
        (!args.catalogId || c.id === args.catalogId) &&
        (!needle || c.name.toLowerCase().includes(needle)),
    );
    const catalogsTable =
      catalogs.length > 0
        ? formatMcpTable(catalogs, [
            { header: "ID", value: (c) => c.id },
            {
              header: "Name",
              value: (c) => c.name,
              format: truncatedCell(60),
            },
            { header: "Base", value: (c) => c.base },
            { header: "Docs", value: (c) => c.documentCount },
            {
              header: "Coverage",
              value: (c) => `${c.coverage.length}/${total}`,
            },
          ])
        : base === "trash"
          ? "No trashed catalogs."
          : "No catalogs.";
    const catalogsText =
      base === "trash" && catalogs.length > 0
        ? `Trashed catalogs (restore with manage_knowledge_catalogs action "restore"):\n${catalogsTable}`
        : catalogsTable;
    const documentsTable =
      documents.length > 0
        ? formatMcpTable(documents, [
            { header: "ID", value: (d) => d.id },
            {
              header: "Name",
              value: (d) => d.name,
              format: truncatedCell(60),
            },
            { header: "Catalog", value: (d) => d.catalogId },
            { header: "Chars", value: (d) => d.charCount },
            {
              header: "Status",
              value: (d) =>
                d.status === "failed" && d.error
                  ? `failed: ${d.error}`
                  : d.status,
              format: truncatedCell(80),
            },
            {
              header: "Coverage",
              value: (d) => `${d.coverage.length}/${total}`,
            },
          ])
        : "No documents.";
    const documentsText =
      base !== "trash" && documents.some((d) => d.status === "failed")
        ? `${documentsTable}\n(retry a failed document with add_knowledge_document retryDocumentId)`
        : documentsTable;
    const { chars, limit } = result.usage;
    return mcpResponse({
      text: [
        catalogsText,
        documentsText,
        ...(omitted > 0
          ? [
              `${omitted} more document${omitted === 1 ? "" : "s"} not shown (listing the ${MAX_DOCUMENT_ROWS} most recently updated). Filter with catalogId or q to narrow the list.`,
            ]
          : []),
        `Usage: ${chars} of ${limit ?? "unlimited"} characters.`,
      ].join("\n\n"),
      meta: buildProjectMeta(
        context,
        args.projectId,
        knowledgePath(args.projectId),
      ),
      structuredContent: {
        catalogs,
        documents,
        documentsOmitted: omitted,
        usage: result.usage,
      },
    });
  }),
};

// ─── add_knowledge_document ──────────────────────────────────────────────────

const addInputSchema = {
  projectId: projectIdSchema,
  catalogId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Catalog id from list_knowledge to add the document to. Required with text or url.",
    ),
  name: knowledgeDocumentNameSchema
    .optional()
    .describe(
      "Document name. Required with text; defaults to the page title with url.",
    ),
  text: knowledgeTextSchema
    .optional()
    .describe("Plain text to add. Pass exactly one of text or url."),
  url: knowledgeUrlSchema
    .optional()
    .describe("Public page to read and add. Pass exactly one of text or url."),
  retryDocumentId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "A failed document's id from list_knowledge, to retry tagging it. Pass instead of text and url.",
    ),
} as const;

type AddArgs = z.infer<z.ZodObject<typeof addInputSchema>>;

export const addKnowledgeDocumentTool = {
  name: "add_knowledge_document",
  config: {
    title: "Add knowledge document",
    description:
      "Add a document to a knowledge base catalog from pasted text or a public URL (file upload is not available over MCP). Pass exactly one of text (with name) or url. The characters count against the organization's plan limit. Tagging which materials the document covers runs in the background: poll list_knowledge until its status is ready or failed. To retry a document whose status is failed, pass its id as retryDocumentId (tagging uses credits again).",
    inputSchema: addInputSchema,
    outputSchema: z.looseObject({
      documentId: z.string(),
      status: z.literal("processing"),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: AddArgs, context) => {
    const { projectId, catalogId, name, text, url, retryDocumentId } = args;
    const customer = { ...context.billing, projectId };
    const meta = buildProjectMeta(context, projectId, knowledgePath(projectId));
    if (retryDocumentId) {
      if (text || url) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Pass retryDocumentId without text or url.",
        );
      }
      const { documentId } = await KnowledgeService.retryTagging({
        customer,
        documentId: retryDocumentId,
      });
      return mcpResponse({
        text: `Retrying tagging of document ${documentId}. It is processing; poll list_knowledge until its status is ready or failed.`,
        meta,
        structuredContent: { documentId, status: "processing" as const },
      });
    }
    if (!text === !url) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Provide exactly one of text or url.",
      );
    }
    if (!catalogId) {
      throw new AppError(
        "VALIDATION_ERROR",
        "catalogId is required with text or url.",
      );
    }
    let documentId: string;
    if (text) {
      if (!name) {
        throw new AppError("VALIDATION_ERROR", "name is required with text.");
      }
      ({ documentId } = await KnowledgeService.addText({
        customer,
        catalogId,
        name,
        text,
      }));
    } else {
      ({ documentId } = await KnowledgeService.addUrl({
        customer,
        catalogId,
        url: url!,
        name,
      }));
    }
    return mcpResponse({
      text: `Added document ${documentId}. It is processing; poll list_knowledge until its status is ready or failed.`,
      meta,
      structuredContent: { documentId, status: "processing" as const },
    });
  }),
};

// ─── manage_knowledge_catalogs ───────────────────────────────────────────────

const CATALOG_ACTIONS = [
  "create",
  "rename",
  "move",
  "trash",
  "restore",
] as const;

const manageInputSchema = {
  projectId: projectIdSchema,
  action: z.enum(CATALOG_ACTIONS),
  catalogId: z
    .string()
    .min(1)
    .optional()
    .describe("Catalog to rename or move."),
  catalogIds: z
    .array(z.string().min(1))
    .min(1)
    .max(100)
    .optional()
    .describe("Catalogs to trash or restore."),
  name: createCatalogSchema.shape.name
    .optional()
    .describe("Catalog name (create, rename)."),
  base: z
    .enum(KNOWLEDGE_BASES)
    .optional()
    .describe(
      '"project" or "shared". For create, where the catalog lives; for move, the target.',
    ),
  parentId: z
    .string()
    .min(1)
    .optional()
    .describe("Parent catalog for a nested catalog (create)."),
} as const;

type ManageArgs = z.infer<z.ZodObject<typeof manageInputSchema>>;

const missing = (field: string, action: string) =>
  new AppError("VALIDATION_ERROR", `${field} is required to ${action}.`);

export const manageKnowledgeCatalogsTool = {
  name: "manage_knowledge_catalogs",
  config: {
    title: "Manage knowledge catalogs",
    description:
      "Create, rename, move, trash or restore knowledge base catalogs. create needs name and base (optional parentId); rename needs catalogId and name; move needs catalogId and base (the target); trash and restore need catalogIds. Moving a catalog to the shared base exposes it and its documents to every project in the organization. Trash is restorable with restore. File upload is not available over MCP and stays in the app. Use list_knowledge to find catalog ids.",
    inputSchema: manageInputSchema,
    outputSchema: z.looseObject({
      action: z.enum(CATALOG_ACTIONS),
      catalogIds: z.array(z.string()),
      ...optionalMetaOutputSchema,
    }),
    annotations: {
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
  },
  handler: withMcpProjectAuth(async (args: ManageArgs, context) => {
    const { projectId, action, catalogId, catalogIds, name, base, parentId } =
      args;
    const scope = {
      organizationId: context.billing.organizationId,
      projectId,
    };
    let ids: string[];
    switch (action) {
      case "create": {
        if (!name || !base) throw missing("name and base", action);
        const created = await KnowledgeService.createCatalog({
          ...scope,
          name,
          base,
          parentId,
        });
        ids = [created.catalogId];
        break;
      }
      case "rename":
        if (!catalogId || !name) throw missing("catalogId and name", action);
        await KnowledgeService.renameCatalog({ ...scope, catalogId, name });
        ids = [catalogId];
        break;
      case "move":
        if (!catalogId || !base) throw missing("catalogId and base", action);
        await KnowledgeService.moveCatalog({
          ...scope,
          catalogId,
          targetBase: base,
        });
        ids = [catalogId];
        break;
      case "trash":
        if (!catalogIds) throw missing("catalogIds", action);
        await KnowledgeService.deleteItems({
          ...scope,
          catalogIds,
          documentIds: [],
        });
        ids = catalogIds;
        break;
      case "restore":
        if (!catalogIds) throw missing("catalogIds", action);
        await KnowledgeService.restoreItems({
          ...scope,
          catalogIds,
          documentIds: [],
        });
        ids = catalogIds;
        break;
    }
    return mcpResponse({
      text: `${action}: ${ids.length} catalog${ids.length === 1 ? "" : "s"} (${ids.join(", ")}).`,
      meta: buildProjectMeta(context, projectId, knowledgePath(projectId)),
      structuredContent: { action, catalogIds: ids },
    });
  }),
};
