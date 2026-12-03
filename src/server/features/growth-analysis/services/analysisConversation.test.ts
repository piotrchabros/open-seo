import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type * as Ai from "ai";
import type { UIMessage } from "ai";
import { beforeEach, expect, it, vi } from "vitest";
import { Markdown } from "@/client/components/Markdown";
import {
  growthActionEvidence,
  growthActions,
  growthAnalyses,
  growthAnalysisActions,
  gscConnections,
  samSessions,
} from "@/db/schema";
import { actionValues } from "@/server/features/growth-actions/services/growthActionTestSupport";
import {
  getAgentSuggestions,
  startAnalysisConversation,
} from "./analysisConversation";

const h = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    importTranscript: vi.fn<(messages: UIMessage[]) => Promise<void>>(),
    model: vi.fn<() => never>(),
  };
});
vi.mock("cloudflare:workers", () => ({
  env: { AUTH_MODE: "local_noauth", DATABASE_PROVIDER: "d1" },
}));
vi.mock("@/db", () => ({
  db: h.testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({
  runBatch: h.testDb.runBatch,
  DB_BATCH_SIZE: 100,
}));
vi.mock("agents", () => ({
  getAgentByName: async () => ({ importTranscript: h.importTranscript }),
}));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  generateText: h.model,
  streamText: h.model,
}));

const { db, client } = h.testDb;
const ACTIONS_URL = "https://app.example/p/project/actions";

const discuss = (projectId = "project") =>
  startAnalysisConversation({
    projectId,
    userId: "person",
    analysisId: "analysis",
    origin: "https://app.example",
  });

async function seedAnalysis(titles: string[], summary = "Two actions.") {
  await db.insert(growthAnalyses).values({
    id: "analysis",
    projectId: "project",
    trigger: "manual",
    status: "completed",
    createdAt: "2026-03-20T10:00:00.000Z",
    estimatedCostUsd: 0,
    capUsd: 0,
    summary,
  });
  for (const [i, title] of titles.entries()) {
    const id = `action-${i + 1}`;
    const score = 90 - i;
    await db
      .insert(growthActions)
      .values(actionValues(id, { title, score, status: "open" }));
    await db.insert(growthAnalysisActions).values({
      analysisId: "analysis",
      actionId: id,
      rank: i + 1,
      outcome: "new",
      title,
      score,
      opportunity: "medium",
      textSource: "rule",
    });
  }
}

beforeEach(async () => {
  await h.testDb.seedProject();
  await client.executeMultiple(`
    DELETE FROM user;
    INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
      VALUES ('person', 'Person', 'person@openseo.so', 1, 0, 0);
    INSERT INTO projects (id, organization_id, name)
      VALUES ('other', 'organization', 'Other');
  `);
  h.importTranscript.mockResolvedValue();
});

it("imports one message with the ranked actions and calls no model", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  await seedAnalysis(["Fix titles", "Write a guide"]);

  const { sessionId } = await discuss();

  expect(await db.select().from(samSessions)).toMatchObject([
    { id: sessionId, userId: "person", title: "Analysis of 2026-03-20" },
  ]);
  const messages = h.importTranscript.mock.calls.flatMap(([batch]) => batch);
  expect(messages).toMatchObject([{ role: "assistant" }]);
  const text = JSON.stringify(messages);
  const link = `${ACTIONS_URL}?tab=analysis&analysisId=analysis`;
  expect(text).toContain("Two actions.");
  expect(text).toContain(`| 1 | [Fix titles](${link}&actionId=action-1) |`);
  expect(text).toContain(`| 2 | [Write a guide](${link}&actionId=action-2) |`);
  expect(h.model).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
});

it.each([
  "[x](https://evil.example)",
  "a | b ![x](https://evil.example/p.png)",
  "](https://evil.example) <https://evil.example> \\",
  "www.evil.example http://https://evil.example `",
  "https&#58;//evil.example",
])("renders no link or extra cell from stored text: %s", async (hostile) => {
  await seedAnalysis([hostile], hostile);

  await discuss();

  const part = h.importTranscript.mock.calls[0][0][0].parts[0];
  const html = renderToStaticMarkup(
    createElement(Markdown, null, part.type === "text" ? part.text : ""),
  );
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href);
  expect(hrefs).toHaveLength(2);
  expect(hrefs.every((href) => href.startsWith(ACTIONS_URL))).toBe(true);
  expect(html.match(/<td/g)).toHaveLength(7);
});

it("states the answers, engines and period behind an AI finding", async () => {
  await seedAnalysis(["Win the prompt"]);
  await db.insert(growthActionEvidence).values({
    id: "evidence-1",
    actionId: "action-1",
    evidenceKey: "signal:ai-gap:p:competitor",
    position: 0,
    kind: "metric",
    label: "AI visibility for this prompt",
    valueText: "x",
    provenance: "measured",
    fromDate: "2026-02-21",
    observedAt: "2026-03-20T00:00:00.000Z",
    sampleSize: 3,
    engines: "ChatGPT, Gemini",
  });

  await discuss();

  expect(JSON.stringify(h.importTranscript.mock.calls)).toContain(
    "3 answers, ChatGPT, Gemini, 2026-02-21 to 2026-03-20",
  );
});

it("refuses another project's analysis without opening a chat", async () => {
  await seedAnalysis([]);

  await expect(discuss("other")).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await db.select().from(samSessions)).toEqual([]);
});

it("archives the chat when the import fails", async () => {
  await seedAnalysis([]);
  h.importTranscript.mockRejectedValueOnce(new Error("unreachable"));

  await expect(discuss()).rejects.toThrow("unreachable");
  const [session] = await db.select().from(samSessions);
  expect(session.archivedAt).not.toBeNull();
});

it("suggests only questions the project's data can answer", async () => {
  const empty = await getAgentSuggestions("project");
  expect(empty.questions.length).toBeGreaterThan(0);
  expect(empty.questions.join()).not.toMatch(/analysis|Search Console/);

  await seedAnalysis(["Fix titles"]);
  await db.insert(gscConnections).values({
    id: "connection",
    projectId: "project",
    organizationId: "organization",
    siteUrl: "sc-domain:openseo.so",
    connectedByUserId: "person",
  });
  const { questions } = await getAgentSuggestions("project");
  expect(questions).toHaveLength(4);
  expect(questions.slice(0, 3)).toEqual([
    "What should I do first from my latest analysis?",
    'How do I do "Fix titles"?',
    "Which pages lost clicks recently?",
  ]);
});
