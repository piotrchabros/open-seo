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
