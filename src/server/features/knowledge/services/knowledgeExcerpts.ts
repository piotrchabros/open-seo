import { sortBy } from "remeda";
import { KnowledgeRepository } from "@/server/features/knowledge/repositories/KnowledgeRepository";
import { subtreeIds } from "@/server/features/knowledge/services/knowledgeViews";

type Scope = { organizationId: string; projectId: string };

const EXCERPT_DOC_CHARS = 2_000;
const EXCERPT_TOTAL_CHARS = 6_000;
const MAX_EXCERPT_DOCS = 8;

/** Text excerpts for one topic: the project's topic catalogs (with subcatalogs) first, then the shared base; newest first in each; capped by characters. */
export async function getTopicExcerpts(
  input: Scope & { topic: string },
): Promise<{ name: string; text: string }[]> {
  const [catalogs, documents] = await Promise.all([
    KnowledgeRepository.listCatalogs(input, { trashed: false }),
    KnowledgeRepository.listDocuments(input, { trashed: false }),
  ]);
  // createCatalogsFromTopics skips a topic whose name is already taken, so a
  // same-named catalog stands in.
  const roots = catalogs.filter(
    (c) =>
      c.projectId === input.projectId &&
      (c.topic === input.topic ||
        c.name.toLowerCase() === input.topic.toLowerCase()),
  );
  const topicIds = new Set(
    subtreeIds(
      catalogs,
      roots.map((c) => c.id),
    ),
  );
  const newest = sortBy(documents, [(d) => d.updatedAt, "desc"]);
  const ordered = [
    ...newest.filter((d) => topicIds.has(d.catalogId)),
    ...newest.filter((d) => d.catalogProjectId === null),
  ];
  const picked: { id: string; name: string; n: number }[] = [];
  let remaining = EXCERPT_TOTAL_CHARS;
  for (const d of ordered) {
    if (remaining <= 0 || picked.length >= MAX_EXCERPT_DOCS) break;
    const n = Math.min(d.charCount, EXCERPT_DOC_CHARS, remaining);
    picked.push({ id: d.id, name: d.name, n });
    remaining -= n;
  }
  const rows = await KnowledgeRepository.getTextPrefixes(
    input.organizationId,
    picked.map((p) => p.id),
    EXCERPT_DOC_CHARS,
  );
  const texts = new Map(rows.map((r) => [r.documentId, r.text]));
  return picked
    .map((p) => ({
      name: p.name,
      text: (texts.get(p.id) ?? "").slice(0, p.n),
    }))
    .filter((e) => e.text);
}
