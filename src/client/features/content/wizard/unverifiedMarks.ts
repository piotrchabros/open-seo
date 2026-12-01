import {
  UNVERIFIED_MARK_CLOSE,
  UNVERIFIED_MARK_OPEN,
} from "@/types/schemas/content";

// Just the hast fields this plugin reads; the package isn't a dependency.
type HastNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

const isRaw = (node: HastNode, value: string) =>
  node.type === "raw" && node.value?.trim().toLowerCase() === value;

function pairMarks(parent: HastNode) {
  const children = parent.children;
  if (!children) return;
  for (const child of children) pairMarks(child);
  for (let i = 0; i < children.length; i++) {
    if (!isRaw(children[i], UNVERIFIED_MARK_OPEN)) continue;
    const close = children.findIndex(
      (node, j) => j > i && isRaw(node, UNVERIFIED_MARK_CLOSE),
    );
    if (close === -1) continue;
    children.splice(i, close - i + 1, {
      type: "element",
      tagName: "mark",
      properties: { dataUnverified: true },
      children: children.slice(i + 1, close),
    });
  }
}

/**
 * react-markdown passes inline HTML to rehype plugins as `raw` nodes and
 * renders whatever is left as escaped text. This turns each sibling pair of
 * the article's `<mark data-unverified>` / `</mark>` markers into a real
 * `mark` element; every other tag, and an unpaired marker, stays text.
 */
export function rehypeUnverifiedMarks() {
  return (tree: HastNode) => pairMarks(tree);
}

export function countUnverified(markdown: string): number {
  return markdown.split(UNVERIFIED_MARK_OPEN).length - 1;
}

/** The article as it is published: unverified markers removed, their text kept. A stray open marker (hand edit) is dropped too. */
export function stripUnverifiedMarks(markdown: string): string {
  return markdown
    .replace(
      new RegExp(
        `${UNVERIFIED_MARK_OPEN}([\\s\\S]*?)${UNVERIFIED_MARK_CLOSE}`,
        "g",
      ),
      "$1",
    )
    .replaceAll(UNVERIFIED_MARK_OPEN, "");
}
