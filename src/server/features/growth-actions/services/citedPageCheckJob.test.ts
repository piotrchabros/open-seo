import type { WorkflowStep } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  aiObservations,
  aiRuns,
  aiSources,
  citedPages,
  growthActionEvidence,
  projectCompetitors,
} from "@/db/schema";
import { CitedPageRepository } from "@/server/features/growth-actions/repositories/CitedPageRepository";
import { CitedPageService } from "./CitedPageService";
import { runCitedPageCheckJob } from "./citedPageCheckJob";
import { day, growthActionTestSupport } from "./growthActionTestSupport";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({
  db: testDb.db,
  withPgClient: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const { actions, statuses, moves, syncAt, seedPrompt } =
  growthActionTestSupport(testDb);

const LISTICLE = "/best-seo-tools";
const PATH_ONLY = "/best-crm-tools";
const FILLER = "We compared each product by price, support and features. ";

/** A readable page that names the competitor Acme and, by default, not the brand. */
const page = ({ title = "Best SEO tools", body = "" } = {}) =>
  `<html><head><title>${title}</title></head><body><h1>Best tools</h1>
    <p>${FILLER.repeat(8)}Acme is a solid pick.</p>${body}</body></html>`;
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html" } });
const headings = "<h2>Tool</h2>".repeat(5);

/** What the cited site answers next. */
let served: () => Response;

const step = {
  do: (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only step.do is reached
} as unknown as WorkflowStep;

/** Two answers cite `path`, a page of the site tools.net. */
async function cite(path: string, title: string | null) {
  await testDb.db.insert(aiSources).values(
    ["answer-1", "answer-2"].map((observationId, position) => ({
      id: `source-${position}`,
      observationId,
      url: `https://tools.net${path}`,
      domain: "tools.net",
      title,
      position,
    })),
  );
}

/** Stores the cited pages, then reads the due ones (or `pageIds`) at day `n`. */
async function check(n: number, pageIds?: string[]) {
  vi.setSystemTime(day(n));
  await CitedPageService.classifyProject("project");
  await runCitedPageCheckJob(
    { projectId: "project", subjectId: "job", pageIds },
    step,
  );
}

const stored = async () => {
  const [row] = await CitedPageRepository.listPages("project");
  return row;
};
const outreach = async () =>
  (await actions()).filter((action) => action.type === "outreach");

beforeEach(async () => {
  await testDb.seedProject();
  await seedPrompt();
  await testDb.db.insert(projectCompetitors).values({
    id: "acme",
    projectId: "project",
    domain: "acme.com",
    name: "Acme",
    updatedBy: "user",
  });
  await testDb.db.insert(aiRuns).values({
    id: "run",
    trackerId: "prompt-tracker",
    projectId: "project",
    trigger: "manual",
    status: "completed",
    locationCode: 2840,
    languageCode: "en",
    createdAt: day(1),
  });
  await testDb.db.insert(aiObservations).values(
    (["chatgpt", "gemini"] as const).map((engine, i) => ({
      id: `answer-${i + 1}`,
      runId: "run",
      promptId: "prompt",
      engine,
      branded: false,
      status: "completed" as const,
      answerMarkdown: "Answer",
    })),
  );
  served = () => html(page());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname === "cloudflare-dns.com")
        return Response.json({ Status: 0, Answer: [] });
      return served();
    }),
  );
});

it("proposes one outreach action for a list that names a competitor, not the brand", async () => {
  await cite(LISTICLE, "Best SEO tools");
  await check(2);
  await syncAt(2);
  await syncAt(3);

  const [created, ...rest] = await outreach();
  expect(rest).toEqual([]);
  expect(created).toMatchObject({ status: "proposed" });
  const evidence = await testDb.db
    .select()
    .from(growthActionEvidence)
    .where(eq(growthActionEvidence.actionId, created.id));
  expect(evidence).toHaveLength(4);
  expect(evidence).toContainEqual(
    expect.objectContaining({
      kind: "page",
      valueText: "Names Acme, not your brand",
      observedAt: day(2),
    }),
  );
  expect(evidence).toContainEqual(
    expect.objectContaining({
      kind: "metric",
      valueText: "Cited in 2 answers",
      sampleSize: 2,
      engines: "ChatGPT, Gemini",
    }),
  );
  expect(
    evidence
      .filter((row) => row.kind === "answer")
      .map((row) => [row.position, row.observationId, row.engines]),
  ).toEqual([
    [2, "answer-1", "ChatGPT"],
    [3, "answer-2", "Gemini"],
  ]);
});

describe("a list that shows the brand", () => {
  it.each([
    ["text", page({ body: "<p>Also try OpenSEO.</p>" })],
    ["title", page({ title: "Best SEO tools: OpenSEO" })],
    ["image alt", page({ body: `<img src="/a.png" alt="OpenSEO logo">` })],
    [
      "link to a subdomain",
      page({ body: `<a href="https://app.openseo.so/">Sign up</a>` }),
    ],
  ])("gets no action when the brand is in the %s", async (_, body) => {
    served = () => html(body);
    await cite(LISTICLE, "Best SEO tools");
    await check(2);
    await syncAt(2);

    expect(await stored()).toMatchObject({
      checkStatus: "checked",
      brandPresent: true,
    });
    expect(await outreach()).toEqual([]);
  });
});

describe("a page that cannot be read in full", () => {
  it.each([
    ["blocked", () => html(page(), 403)],
    [
      "built with JavaScript",
      () =>
        html(
          `<html><head><title>Acme app</title></head><body><div id="root"></div><script src="/a.js"></script></body></html>`,
        ),
    ],
    [
      "truncated",
      () => html(page({ body: `<p>${"word ".repeat(250_000)}</p>` })),
    ],
  ])("is unreadable and gets no action when %s", async (_, response) => {
    served = response;
    await cite(LISTICLE, "Best SEO tools");
    await check(2);
    await syncAt(2);

    expect(await stored()).toMatchObject({
      checkStatus: "unreadable",
      brandPresent: null,
    });
    expect(await outreach()).toEqual([]);
  });
});

it("keeps the class a user chose through classifying and checking", async () => {
  served = () => html(page({ body: headings }));
  await cite(PATH_ONLY, null);
  await CitedPageService.classifyProject("project");
  await testDb.db
    .update(citedPages)
    .set({ class: "other", classSource: "user" });
  await check(2, [(await stored()).id]);
  await CitedPageService.classifyProject("project");

  expect(await stored()).toMatchObject({
    class: "other",
    classSource: "user",
    checkStatus: "checked",
  });
});

it("withdraws an open proposal only when a later check finds the brand", async () => {
  await cite(LISTICLE, "Best SEO tools");
  await check(2);
  await syncAt(2);
  const [{ dedupeKey }] = await outreach();
  const { id } = await stored();

  served = () => html(page(), 403);
  await check(3, [id]);
  await syncAt(3);
  expect(await stored()).toMatchObject({
    checkStatus: "unreadable",
    brandPresent: null,
  });
  expect(await statuses()).toEqual({ [dedupeKey]: "proposed" });

  served = () => html(page({ body: "<p>Also try OpenSEO.</p>" }));
  await check(4, [id]);
  await syncAt(4);
  expect(await statuses()).toEqual({ [dedupeKey]: "no_longer_applies" });
  expect(await moves(dedupeKey)).toEqual([
    "no_longer_applies:no_longer_applies",
  ]);
});

it("confirms a page found only by its path and keeps it confirmed", async () => {
  served = () => html(page({ body: headings }));
  await cite(PATH_ONLY, null);
  await check(2);
  expect(await stored()).toMatchObject({
    class: "listicle",
    ruleKey: "page_listicle",
  });

  await CitedPageService.classifyProject("project");
  expect(await stored()).toMatchObject({
    class: "listicle",
    ruleKey: "page_listicle",
  });
});
