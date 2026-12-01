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
    const result = await KnowledgeService.list({
      organizationId: context.billing.organizationId,
      projectId: args.projectId,
      base: args.base ?? "all",
      catalogId: args.catalogId,
      q: args.q,
    });
    const documents = result.documents.slice(0, MAX_DOCUMENT_ROWS);
    const omitted = result.documents.length - documents.length;
    const total = KNOWLEDGE_MATERIALS.length;
    const catalogsText =
      result.catalogs.length > 0
        ? formatMcpTable(result.catalogs, [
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
        : "No catalogs.";
    const documentsText =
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
            { header: "Status", value: (d) => d.status },
            {
              header: "Coverage",
              value: (d) => `${d.coverage.length}/${total}`,
            },
          ])
        : "No documents.";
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
        catalogs: result.catalogs,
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
    .describe("Catalog id from list_knowledge to add the document to."),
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
} as const;

type AddArgs = z.infer<z.ZodObject<typeof addInputSchema>>;

export const addKnowledgeDocumentTool = {
  name: "add_knowledge_document",
  config: {
    title: "Add knowledge document",
    description:
      "Add a document to a knowledge base catalog from pasted text or a public URL (file upload is not available over MCP). Pass exactly one of text (with name) or url. The characters count against the organization's plan limit. Tagging which materials the document covers runs in the background: poll list_knowledge until its status is ready.",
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
    const { projectId, catalogId, name, text, url } = args;
    if (!text === !url) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Provide exactly one of text or url.",
      );
    }
    const customer = { ...context.billing, projectId };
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
      text: `Added document ${documentId}. It is processing; poll list_knowledge until its status is ready.`,
      meta: buildProjectMeta(context, projectId, knowledgePath(projectId)),
      structuredContent: { documentId, status: "processing" as const },
    });
  }),
};
