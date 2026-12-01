import type { SchemaIssue } from "@/types/schemas/schemaMarkup";
import { ruleFor } from "./rules";

export type JsonLdNode = { types: string[]; data: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeType(type: string): string {
  return type.replace(/^(?:https?:\/\/schema\.org\/|schema:)/i, "");
}

function collectNodes(value: unknown, nodes: JsonLdNode[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectNodes(item, nodes);
    return;
  }
  if (!isRecord(value)) return;

  const types = [value["@type"]]
    .flat()
    .filter((t): t is string => typeof t === "string")
    .map(normalizeType);
  if (types.length > 0) nodes.push({ types, data: value });

  collectNodes(value["@graph"], nodes);
}

/** Parses JSON-LD script bodies into top-level typed nodes (no nested-property descent). */
export function extractJsonLdNodes(scripts: string[]): {
  nodes: JsonLdNode[];
  errors: string[];
} {
  const nodes: JsonLdNode[] = [];
  const errors: string[] = [];
  scripts.forEach((script, i) => {
    try {
      collectNodes(JSON.parse(script), nodes);
    } catch (error) {
      errors.push(
        `Script ${i + 1}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
  return { nodes, errors };
}

function isPresent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/** Lists the found types and the rule violations of each typed node. */
export function validateJsonLd(extracted: {
  nodes: JsonLdNode[];
  errors: string[];
}): { types: string[]; issues: SchemaIssue[] } {
  const types = new Set<string>();
  const issues: SchemaIssue[] = [];
  for (const node of extracted.nodes) {
    for (const type of node.types) {
      types.add(type);
      const rule = ruleFor(type);
      if (!rule) continue;
      for (const property of rule.required) {
        if (!isPresent(node.data[property])) {
          issues.push({ type, property, severity: "critical" });
        }
      }
      for (const property of rule.recommended) {
        if (!isPresent(node.data[property])) {
          issues.push({ type, property, severity: "recommended" });
        }
      }
    }
  }
  const parseErrors = extracted.errors.map(
    (): SchemaIssue => ({
      type: "JSON-LD",
      property: null,
      severity: "parse_error",
    }),
  );
  return { types: [...types], issues: [...issues, ...parseErrors] };
}
