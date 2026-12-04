/* eslint-disable max-lines -- one suite for the content service, sharing its mocks and seeding */
import { beforeEach, expect, it, vi } from "vitest";
import type { WorkflowStep } from "cloudflare:workers";
import { AiVisibilityRepository } from "@/server/features/ai-visibility/repositories/AiVisibilityRepository";
import { configuration } from "@/server/features/ai-visibility/services/aiVisibilityTestFixtures";
import { eq } from "drizzle-orm";
import {
  contentItems,
  contentRecommendations,
  growthActionEvents,
  growthActions,
} from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import { PromptIntelligenceService } from "@/server/features/prompt-intelligence/services/PromptIntelligenceService";
import type { GrowthJobPayload } from "@/server/workflows/growthJobs";
import { ContentRepository } from "../repositories/ContentRepository";
import {
  actionValues,
  growthActionTestSupport,
} from "@/server/features/growth-actions/services/growthActionTestSupport";
import { ContentService } from "./ContentService";
import { runArticleGenerationJob } from "./articleGenerationJob";
import {
  addGapRecommendation,
  refreshRecommendations,
} from "./contentRecommendations";

const { testDb, createWorkflow, getWorkflow, generateText } = await vi.hoisted(
  async () => {
    const { createTestDb } = await import("@/db/testDb");
    return {
      testDb: await createTestDb(),
      createWorkflow:
        vi.fn<
          (options: { id: string; params: GrowthJobPayload }) => Promise<void>
        >(),
      getWorkflow: vi.fn(),
      generateText: vi.fn<(options: { prompt: string }) => Promise<unknown>>(),
    };
  },
);
vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "d1",
    GROWTH_JOB_WORKFLOW: { create: createWorkflow, get: getWorkflow },
  },
}));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  DB_BATCH_SIZE: 50,
}));
// Self-hosted, so the allowance and credit gates are no-ops.
vi.mock("@/server/lib/runtime-env", () => ({
  isHostedServerAuthMode: async () => false,
  getOptionalEnvValue: async () => undefined,
}));
vi.mock("ai", () => ({
  generateText,
  Output: { object: (value: unknown) => value },
}));
vi.mock("@/server/lib/openrouter", () => ({
  getOpenRouterAccess: () => ({ apiKey: "key" }),
  requireOpenRouterAccess: async () => ({ apiKey: "key" }),
  buildChatAgentModel: vi.fn(),
}));
vi.mock("@/server/lib/chatAgent", () => ({
  requireOpenRouterCostUsd: async () => 0,
}));

// Runs each workflow step inline, once.
const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;

const customer = {
  organizationId: "organization",
  projectId: "project",
  userId: "user",
  userEmail: "user@example.com",
};
let promptId: string;

beforeEach(async () => {
  getWorkflow.mockRejectedValue(new Error("instance.not_found"));
  await testDb.seedProject();
  const config = configuration();
  promptId = config.prompts[0].id;
  await AiVisibilityRepository.saveConfiguration(config);
  await PromptIntelligenceService.overrideClassification({
    projectId: "project",
    promptId,
    priority: 4,
  });
  // One answer that cites the page the article is published at.
  await AiVisibilityRepository.createRun(
    {
      id: "run",
      trackerId: config.tracker.id,
      projectId: "project",
      trigger: "baseline",
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt: new Date().toISOString(),
    },
    [
      {
        id: "observation",
        runId: "run",
        promptId,
        engine: "chatgpt",
        branded: false,
      },
    ],
  );
  await AiVisibilityRepository.persistAnswer({
    observationId: "observation",
    values: { status: "completed", answerMarkdown: "See the guide." },
    sources: [
      {
        id: "source",
        observationId: "observation",
        url: "https://openseo.so/guide",
        domain: "openseo.so",
        position: 1,
      },
    ],
    matches: [],
  });
  generateText.mockResolvedValue({
    output: {
      title: "Guide",
      sections: [
        {
          heading: "H",
          paragraphs: [{ text: "Unsourced claim.", items: [], sourceIds: [] }],
        },
      ],
    },
  });
});

const writeRows = async () =>
  (
    await ContentService.listRecommendations({
      projectId: "project",
      type: "write",
    })
  ).recommendations.map((r) => r.promptId);

it("a write recommendation for a high-priority prompt closes once an item exists for it", async () => {
  await refreshRecommendations("project");
  expect(await writeRows()).toEqual([promptId]);

  await ContentService.createItem({ customer, origin: "prompt", promptId });
  expect(await writeRows()).toEqual([]);
});

const closeByUser = (dedupeKey: string) =>
  testDb.db
    .update(contentRecommendations)
    .set({ status: "done", closedByUser: true })
    .where(eq(contentRecommendations.dedupeKey, dedupeKey));

it("a recommendation a person closed stays closed over a refresh and reopens once the problem has gone and come back", async () => {
  await refreshRecommendations("project");
  await closeByUser(`write:${promptId}`);
  await refreshRecommendations("project");
  expect(await writeRows()).toEqual([]);

  // The prompt drops out of the candidates, then qualifies again.
  const setPriority = (priority: number) =>
    PromptIntelligenceService.overrideClassification({
      projectId: "project",
      promptId,
      priority,
    });
  await setPriority(1);
  await refreshRecommendations("project");
  await setPriority(4);
  await refreshRecommendations("project");
  expect(await writeRows()).toEqual([promptId]);
});

it.each([
  { status: "done", moved: "done:source_closed" },
  { status: "dismissed", moved: "dismissed:source_closed" },
] as const)(
  "a person closing a recommendation as $status closes its action as that person",
  async ({ status, moved }) => {
    const { moves, statuses } = growthActionTestSupport(testDb);
    await refreshRecommendations("project");
    const [rec] = (
      await ContentService.listRecommendations({ projectId: "project" })
    ).recommendations;
    const actor = { kind: "user", userId: "user", label: null } as const;

    await ContentService.setRecommendationStatus({
      projectId: "project",
      recommendationId: rec.id,
      status,
      actor,
    });

    const key = `content:prompt:${promptId}`;
    expect((await statuses())[key]).toBe(status);
    expect(await moves(key)).toEqual([moved]);
    const events = await testDb.db.select().from(growthActionEvents);
    expect(events.at(-1)).toMatchObject({
      actorKind: "user",
      actorUserId: "user",
    });
    await expect(
      ContentService.setRecommendationStatus({
        projectId: "project",
        recommendationId: rec.id,
        status,
        actor,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  },
);

it("a brand-gap recommendation a person closed stays closed and cannot be re-added", async () => {
  await addGapRecommendation("project", { promptId, gapPct: 50 });
  await closeByUser(`write:${promptId}`);

  await expect(
    addGapRecommendation("project", { promptId, gapPct: 50 }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await writeRows()).toEqual([]);
});

it("a generate request refused after its item is created leaves no item and reopens the prompt's write recommendation", async () => {
  await refreshRecommendations("project");
  expect(await writeRows()).toEqual([promptId]);

  await expect(
    ContentService.createAndGenerate({
      customer,
      promptId,
      documentIds: ["missing"],
    }),
  ).rejects.toThrow("Document not found.");
  expect(await ContentRepository.listItems("project", {})).toEqual([]);
  expect(await writeRows()).toEqual([promptId]);
  expect(createWorkflow).not.toHaveBeenCalled();
});

it("generation keeps the user's brief and marks unsourced paragraphs", async () => {
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "prompt",
    promptId,
  });
  await ContentService.saveStep({
    customer,
    itemId,
    step: "brief",
    briefMarkdown: "My brief",
  });
  await ContentService.generateArticle({ customer, itemId });

  const [[{ params }]] = createWorkflow.mock.calls;
  if (params.kind !== "articleGeneration") throw new Error(params.kind);
  await runArticleGenerationJob(params, step);

  const item = await ContentService.getItem({
    organizationId: "organization",
    projectId: "project",
    itemId,
  });
  expect(item.brief?.bodyMarkdown).toBe("My brief");
  expect(item.latest?.kind).toBe("generated");
  expect(item.latest?.bodyMarkdown).toContain(
    "<mark data-unverified>Unsourced claim.</mark>",
  );
  expect(item.status).toBe("draft");
});

const modelArticle = (text: string, sourceIds: string[]) => ({
  output: {
    title: "Guide",
    sections: [{ heading: "H", paragraphs: [{ text, items: [], sourceIds }] }],
  },
});
// Too short, no meta description, no internal link: three red rules.
const draft = modelArticle("Fact one in 2024.", ["S1", "S2"]);
const longSentences = Array.from(
  { length: 12 },
  () =>
    "This sentence keeps going on and on with many plain words so that the reader has to work very hard to follow it to the end.",
).join(" ");

it.each([
  {
    name: "after generation, a revision with more red rules is not used",
    revision: modelArticle(longSentences, ["S1", "S2"]),
    kind: "generated",
    status: "not_used",
  },
  {
    name: "after generation, a revision that drops a cited source is not used",
    revision: modelArticle("Fact one in 2024, in short.", ["S2"]),
    kind: "generated",
    status: "not_used",
  },
  {
    name: "after generation, a revision that drops a number of the draft is not used",
    revision: modelArticle("Fact one, in short.", ["S1", "S2"]),
    kind: "generated",
    status: "not_used",
  },
  {
    name: "after generation, a revision with no more red rules becomes the current version",
    revision: modelArticle("Fact one in 2024, in short.", ["S1", "S2"]),
    kind: "revised",
    status: "used",
  },
])("$name", async ({ revision, kind, status }) => {
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "prompt",
    promptId,
  });
  await ContentRepository.replaceSources("project", itemId, [
    { documentId: null, title: "One", excerpt: "Fact one." },
    { documentId: null, title: "Two", excerpt: "Fact two." },
  ]);
  await ContentService.generateArticle({ customer, itemId });
  const [[{ params }]] = createWorkflow.mock.calls;
  if (params.kind !== "articleGeneration") throw new Error(params.kind);
  generateText.mockResolvedValueOnce(draft).mockResolvedValueOnce(revision);
  await runArticleGenerationJob(params, step);

  // The model sees only the red rules.
  const sent: unknown = JSON.parse(generateText.mock.calls[1][0].prompt);
  expect(sent).toMatchObject({
    problems: [
      { rule: "meta_description_length" },
      { rule: "text_length" },
      { rule: "internal_links" },
    ],
  });
  const item = await ContentService.getItem({
    organizationId: "organization",
    projectId: "project",
    itemId,
  });
  expect(item.versions.map((v) => v.kind)).toContain("generated");
  expect(item.latest?.kind).toBe(kind);
  expect(item.revision).toMatchObject({ status, redBefore: 3 });
  const [scored] = await testDb.db
    .select({ id: contentItems.scoredVersionId })
    .from(contentItems)
    .where(eq(contentItems.id, itemId));
  expect(scored.id).toBe(item.latest?.id);
});

const getItem = (itemId: string) =>
  ContentService.getItem({
    organizationId: "organization",
    projectId: "project",
    itemId,
  });
const runQueuedJob = async (itemId: string) => {
  await ContentService.generateArticle({ customer, itemId });
  const params = createWorkflow.mock.lastCall?.[0].params;
  if (params?.kind !== "articleGeneration") throw new Error("no job");
  await runArticleGenerationJob(params, step);
};

it("an optimize revision works from the user's latest edit of their own article", async () => {
  const edited = "# Guide\n\nMy edited text.";
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "optimize",
    sourceText: "# Guide\n\nMy original text.",
  });
  await ContentService.saveVersion({
    customer,
    itemId,
    bodyMarkdown: edited,
  });
  generateText.mockResolvedValueOnce({ output: { edits: [] } });
  await runQueuedJob(itemId);

  const sent: unknown = JSON.parse(generateText.mock.calls[0][0].prompt);
  expect(sent).toMatchObject({
    original: {
      blocks: [
        { block: 1, markdown: "# Guide" },
        { block: 2, markdown: "My edited text." },
      ],
    },
  });
  expect((await getItem(itemId)).latest?.bodyMarkdown).toBe(edited);
});

it("optimize keeps blocks the model does not edit byte for byte and applies its edits", async () => {
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "optimize",
    sourceText:
      "# Guide\n\nAI answers quote pages that answer the question early. See [our study](https://example.com/study) for the numbers we measured last year.\n\n![Citation chart](https://example.com/chart.png)\n\n## Details\n\nLong sentences slow readers down.\n",
  });
  generateText.mockResolvedValueOnce({
    output: {
      edits: [
        {
          action: "insert_after",
          block: 3,
          markdown: "- Answer early\n- Cite your data",
          check: "structure",
          summary: "Added a list",
          sourceIds: [],
        },
        {
          action: "replace",
          block: 5,
          markdown: "Long sentences slow readers. Short ones help.",
          check: "style",
          summary: "Shorter sentences",
          sourceIds: ["ORIGINAL"],
        },
        {
          action: "replace",
          block: 99,
          markdown: "Gone",
          check: null,
          summary: "x",
          sourceIds: [],
        },
      ],
    },
  });
  await runQueuedJob(itemId);

  const item = await getItem(itemId);
  expect(item.latest?.bodyMarkdown).toBe(
    "# Guide\n\nAI answers quote pages that answer the question early. See [our study](https://example.com/study) for the numbers we measured last year.\n\n![Citation chart](https://example.com/chart.png)\n\n- <mark data-unverified>Answer early</mark>\n- <mark data-unverified>Cite your data</mark>\n\n## Details\n\nLong sentences slow readers. Short ones help.\n",
  );
  expect(item.changes).toMatchObject([
    {
      check: "structure",
      beforeText: null,
      afterText: "- Answer early\n- Cite your data",
    },
    {
      check: "style",
      beforeText: "Long sentences slow readers down.",
      afterText: "Long sentences slow readers. Short ones help.",
    },
  ]);
});

it("an optimize result that drops more than 15% of the words is not saved", async () => {
  const source =
    "My own article has enough words in this paragraph that cutting it down to one word is clearly far too much to keep.\n";
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "optimize",
    sourceText: source,
  });
  generateText.mockResolvedValueOnce({
    output: {
      edits: [
        {
          action: "replace",
          block: 1,
          markdown: "Short.",
          check: null,
          summary: "Cut",
          sourceIds: ["ORIGINAL"],
        },
      ],
    },
  });
  await expect(runQueuedJob(itemId)).rejects.toThrow("ARTICLE_SHORTENED");

  const item = await getItem(itemId);
  expect(item.generationError).toBe("ARTICLE_SHORTENED");
  expect(item.latest).toMatchObject({
    kind: "source_import",
    bodyMarkdown: source,
  });
});

it("without a tracker the article is written in the project's language", async () => {
  await testDb.client.executeMultiple(
    "DELETE FROM ai_trackers; UPDATE projects SET language_code = 'pl'",
  );
  generateText.mockResolvedValueOnce({ output: { prompt: "Jak śledzić AI?" } });
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "title",
    title: "Śledzenie AI",
  });
  generateText.mockClear();
  await ContentService.generateArticle({ customer, itemId });
  const [[{ params }]] = createWorkflow.mock.calls;
  if (params.kind !== "articleGeneration") throw new Error(params.kind);
  await runArticleGenerationJob(params, step);

  expect(generateText).toHaveBeenCalled();
  for (const [{ prompt }] of generateText.mock.calls) {
    const body: unknown = JSON.parse(prompt);
    expect(body).toMatchObject({ language: "pl" });
  }
});

it("a failed generation stores its error code and a retry clears it", async () => {
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "prompt",
    promptId,
  });

  generateText.mockRejectedValueOnce(
    new AppError("RATE_LIMITED", "provider detail"),
  );
  await expect(runQueuedJob(itemId)).rejects.toThrow("RATE_LIMITED");
  const failed = await getItem(itemId);
  expect(failed.generationStatus).toBe("failed");
  expect(failed.generationError).toBe("RATE_LIMITED");

  await ContentService.generateArticle({ customer, itemId });
  expect((await getItem(itemId)).generationError).toBeNull();
});

it("a published item whose URL an AI answer cites is tracked", async () => {
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "prompt",
    promptId,
  });
  const item = await ContentService.updateStatus({
    customer,
    itemId,
    status: "published",
    publicationUrl: "https://openseo.so/guide?utm_source=x",
  });
  expect(item.citations).toBe(1);
  expect(item.status).toBe("tracked");
});

it("publishing an article again completes the action that was reopened after its first publication", async () => {
  const { statuses } = growthActionTestSupport(testDb);
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "prompt",
    promptId,
  });
  await testDb.db
    .update(contentItems)
    .set({ status: "draft", publishedAt: "2020-01-01T00:00:00.000Z" });
  await testDb.db.insert(growthActions).values(
    actionValues("own", {
      status: "open",
      origin: "user",
      contentItemId: itemId,
      statusChangedAt: "2021-01-01T00:00:00.000Z",
    }),
  );

  await ContentService.updateStatus({
    customer,
    itemId,
    status: "published",
    publicationUrl: "https://openseo.so/again",
  });

  expect(await statuses()).toMatchObject({ own: "done" });
});

it("a revision replaces the optimize recommendation and keeps the original's prompt and URL", async () => {
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "prompt",
    promptId,
  });
  await ContentService.updateStatus({
    customer,
    itemId,
    status: "published",
    publicationUrl: "https://openseo.so/other",
  });
  await ContentRepository.updateItem(
    "project",
    itemId,
    { publishedAt: "2020-01-01T00:00:00.000Z" },
    new Date().toISOString(),
  );
  const optimizeRows = async () =>
    (
      await ContentService.listRecommendations({
        projectId: "project",
        type: "optimize",
      })
    ).recommendations;

  await refreshRecommendations("project");
  expect(await optimizeRows()).toHaveLength(1);

  const { itemId: revisionId } = await ContentService.createItem({
    customer,
    origin: "optimize",
    sourceText: "# Guide\n\nBody",
    revisesItemId: itemId,
  });
  expect(await optimizeRows()).toEqual([]);
  const revision = await ContentService.getItem({
    organizationId: customer.organizationId,
    projectId: "project",
    itemId: revisionId,
  });
  expect(revision.promptId).toBe(promptId);
  expect(revision.publicationUrl).toBe("https://openseo.so/other");
});

it("accepting a title item's proposed prompt tracks it and links the item", async () => {
  generateText.mockResolvedValueOnce({
    output: { prompt: "Which tool tracks AI answers?" },
  });
  const { itemId, proposedPrompt } = await ContentService.createItem({
    customer,
    origin: "title",
    title: "Tracking AI answers",
  });
  expect(proposedPrompt).toBe("Which tool tracks AI answers?");

  const view = await ContentService.saveStep({
    customer,
    itemId,
    step: "prompt",
  });

  const config = await AiVisibilityRepository.getConfiguration("project");
  const tracked = config?.prompts.find((p) => p.id === view.promptId);
  expect(tracked).toMatchObject({
    text: "Which tool tracks AI answers?",
    archived: false,
  });
  expect(view.prompt).toBe(proposedPrompt);
  expect(view.proposedPrompt).toBeNull();
});

it("a generation whose workflow died is failed on read, so it can be retried", async () => {
  const { itemId } = await ContentService.createItem({
    customer,
    origin: "prompt",
    promptId,
  });
  await ContentService.generateArticle({ customer, itemId });
  // Past the startup grace, with no workflow instance behind it.
  await testDb.client.execute({
    sql: "UPDATE content_items SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?",
    args: [itemId],
  });

  const item = await ContentService.getItem({
    organizationId: "organization",
    projectId: "project",
    itemId,
  });
  expect(item.generationStatus).toBe("failed");
  await ContentService.generateArticle({ customer, itemId });
  expect(createWorkflow).toHaveBeenCalledTimes(2);
});
