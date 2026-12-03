import { expect, it, vi } from "vitest";
import { day, growthActionTestSupport } from "./growthActionTestSupport";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const support = growthActionTestSupport(testDb);
const { exec, action, syncAt, moves, dump } = support;

it("keeps one action per contradicted section and withdraws it once a newer audit has none", async () => {
  const FACTS = "facts:prompt:positioning";
  await testDb.seedProject();
  await support.seedPrompt();
  await support.seedAnswers(1, [{ mentioned: true, cited: false }]);
  const analysis = async (n: number, audited: 0 | 1, statements: string[]) => {
    await exec(`INSERT INTO brand_analysis_runs (id, project_id, status, window_start,
        window_end, created_by, created_at, completed_at, consistency_audited)
      VALUES ('brand-${n}', 'project', 'completed', '${day(0)}', '${day(n + 1)}',
        'user', '${day(n)}', '${day(n + 1)}', ${audited})`);
    for (const [i, statement] of statements.entries()) {
      await exec(`INSERT INTO brand_analysis_statements
        (id, run_id, observation_id, statement, conflicts_with, explanation)
        VALUES ('statement-${n}-${i}', 'brand-${n}', 'answer-1-0', '${statement}',
          'positioning', 'It is open source.')`);
    }
  };
  const stored = async () => {
    const { actions: rows, sources: links } = await dump();
    return [
      rows.map((row) => [row.dedupeKey, row.type, row.status]),
      links.map((link) => [link.state, link.brandStatementId]),
    ];
  };

  await analysis(1, 1, ["OpenSEO is closed source.", "OpenSEO is not open."]);
  await syncAt(2);
  expect(await stored()).toEqual([
    [[FACTS, "facts", "proposed"]],
    [["open", "statement-1-0"]],
  ]);
  // Two statements of one answer; the window's end is exclusive.
  expect((await dump()).evidence).toMatchObject([
    {
      sampleSize: 1,
      engines: "ChatGPT",
      fromDate: day(0).slice(0, 10),
      observedAt: day(1),
    },
  ]);

  await analysis(3, 1, ["OpenSEO is proprietary."]);
  // Says nothing about the statements.
  await analysis(4, 0, []);
  await syncAt(5);
  expect(await stored()).toEqual([
    [[FACTS, "facts", "proposed"]],
    [["open", "statement-3-0"]],
  ]);
  const { reason } = await action(FACTS);
  expect(reason).toContain("OpenSEO is proprietary.");

  await analysis(6, 1, []);
  await syncAt(7);
  await syncAt(8);
  expect(await moves(FACTS)).toEqual(["no_longer_applies:no_longer_applies"]);
  expect(await action(FACTS)).toMatchObject({ reason });
});

it("names the engines of the answers behind a content action's visibility", async () => {
  await testDb.seedProject();
  await support.seedWrite();
  await support.seedAnswers(1, [
    { mentioned: true, cited: false },
    { mentioned: false, cited: false },
  ]);
  await syncAt(2);

  const { evidence } = await dump();
  expect(
    evidence.find((row) => row.evidenceKey === "visibility:prompt"),
  ).toMatchObject({ sampleSize: 2, engines: "ChatGPT, Gemini" });
});
