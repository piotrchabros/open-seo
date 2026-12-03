import { and, asc, eq, sql } from "drizzle-orm";
import { expect, vi } from "vitest";
import {
  aiMatches,
  aiObservations,
  aiPromptOverrides,
  aiPrompts,
  aiRuns,
  aiTrackers,
  contentRecommendations,
  growthActionEvents,
  growthActionEvidence,
  growthActions,
  growthActionSources,
  growthActionTargets,
  rankCheckRuns,
  rankSnapshots,
  rankTrackingConfigs,
  rankTrackingKeywords,
} from "@/db/schema";
import type { createTestDb } from "@/db/testDb";
import { SYSTEM_ACTOR } from "@/server/features/growth-actions/types";
import { toRankTrackingTimestamp } from "@/server/features/rank-tracking/rankTrackingTimestamps";
import type { PageFetchClass } from "@/shared/audit-fetch-class";
import { getIssueDescriptor } from "@/shared/audit-issues";
import {
  GROWTH_ACTION_STATUSES,
  type GrowthActionStatus,
} from "@/types/schemas/growthActions";
import { syncActions } from "./syncActions";

/** Midnight UTC of a day in March 2026; every test tells its story in days. */
export const day = (n: number) => new Date(Date.UTC(2026, 2, n)).toISOString();

/** Per finding, the moves a status makes. A status not listed stays silent. */
const DONE = "done:resolved_automatically";
const GONE = "no_longer_applies:no_longer_applies";
const OUTCOMES: Record<
  string,
  Partial<Record<GrowthActionStatus, string[]>>
> = {
  reported: { no_longer_applies: ["proposed:reappeared"] },
  resolved: { proposed: [GONE], open: [DONE], in_progress: [DONE] },
  returned: {
    proposed: [GONE, "proposed:reappeared"],
    open: [DONE, "open:reappeared"],
    in_progress: [DONE, "open:reappeared"],
    done: ["open:reappeared"],
    measured: ["open:reappeared"],
    dismissed: ["proposed:reappeared"],
    no_longer_applies: ["proposed:reappeared"],
  },
  withdrawn: { proposed: [GONE] },
  "withdrawn, started": { proposed: [GONE], open: ["in_progress:started"] },
  "withdrawn, then back": {
    proposed: [GONE, "proposed:reappeared"],
    no_longer_applies: ["proposed:reappeared"],
  },
  "closed as dismissed": {
    proposed: ["dismissed:source_closed"],
    open: ["dismissed:source_closed"],
    in_progress: ["dismissed:source_closed"],
  },
  "closed as done": {
    proposed: ["done:source_closed"],
    open: ["done:source_closed"],
    in_progress: ["done:source_closed"],
  },
};

export const everyStatus = <T>(findings: T[]) =>
  findings.flatMap((finding) =>
    GROWTH_ACTION_STATUSES.map((from) => [finding, from] as const),
  );

export const actionValues = (
  id: string,
  overrides: Partial<typeof growthActions.$inferInsert> = {},
): typeof growthActions.$inferInsert => ({
  id,
  projectId: "project",
  dedupeKey: id,
  type: "content",
  origin: "imported",
  status: "proposed",
  title: id,
  theme: "theme",
  reason: "reason",
  steps: "steps",
  opportunity: "medium",
  effort: "small",
  score: 50,
  lastEventId: `${id}-event`,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...overrides,
});

/** SQL seeds and reads over the five action tables. */
export function growthActionTestSupport({
  client,
  db,
}: Awaited<ReturnType<typeof createTestDb>>) {
  const exec = (statements: string) => client.executeMultiple(statements);

  /** A finished audit; `issues` maps an issue type to its number of pages. */
  async function audit(
    id: string,
    completedOn: number,
    issues: Record<string, number>,
    options: {
      host?: string;
      projectId?: string;
      status?: string;
      excludePaths?: string[];
      /** How each crawled page was fetched; one readable page by default. */
      pages?: [PageFetchClass, statusCode: number][];
    } = {},
  ) {
    const {
      host = "openseo.so",
      projectId = "project",
      excludePaths,
      pages: crawled = [["ok", 200]],
    } = options;
    const config = { maxPages: 500, lighthouseStrategy: "none", excludePaths };
    await exec(`INSERT INTO audits
      (id, project_id, started_by_user_id, start_url, status, config, completed_at)
      VALUES ('${id}', '${projectId}', 'user', 'https://${host}/',
        '${options.status ?? "completed"}', '${JSON.stringify(config)}', '${day(completedOn)}')`);
    for (const [n, [fetchClass, statusCode]] of crawled.entries()) {
      await exec(`INSERT INTO audit_pages (id, audit_id, url, fetch_class, status_code)
        VALUES ('${id}-page-${n}', '${id}', 'https://${host}/page-${n}', '${fetchClass}', ${statusCode})`);
    }
    for (const [type, pages] of Object.entries(issues)) {
      const severity = getIssueDescriptor(type)?.severity;
      await exec(`WITH RECURSIVE pages(n) AS
        (SELECT 1 UNION ALL SELECT n + 1 FROM pages WHERE n < ${pages})
        INSERT INTO audit_issues (id, audit_id, page_url, issue_type, severity)
        SELECT '${id}-${type}-' || n, '${id}', 'https://${host}/page-' || n, '${type}', '${severity}'
        FROM pages`);
    }
  }

  async function seedPrompt(projectId = "project", id = "prompt") {
    await db
      .insert(aiTrackers)
      .values({ id: `${id}-tracker`, projectId, createdAt: day(1) });
    await db.insert(aiPrompts).values({
      id,
      trackerId: `${id}-tracker`,
      topic: "Tools",
      text: "Which SEO tools?",
      createdAt: day(1),
    });
  }

  /** A prompt with an open write recommendation, imported as `content:prompt:prompt`. */
  async function seedWrite() {
    await seedPrompt();
    await db
      .insert(aiPromptOverrides)
      .values({ promptId: "prompt", priority: 1, updatedAt: day(1) });
    await db.insert(contentRecommendations).values({
      id: "write",
      projectId: "project",
      type: "write",
      promptId: "prompt",
      reasonKey: "no_content",
      priority: 100,
      source: "visibility",
      dedupeKey: "write:prompt",
      createdAt: day(1),
      updatedAt: day(1),
    });
  }

  /** One answer of `seedPrompt`'s prompt per entry, each from its own engine, in a run on day `n`. */
  async function seedAnswers(
    n: number,
    answers: { mentioned: boolean; cited: boolean }[],
  ) {
    const engines = ["chatgpt", "gemini", "perplexity"] as const;
    await db.insert(aiRuns).values({
      id: `run-${n}`,
      trackerId: "prompt-tracker",
      projectId: "project",
      trigger: "manual",
      status: "completed",
      locationCode: 2840,
      languageCode: "en",
      createdAt: day(n),
    });
    for (const [i, answer] of answers.entries()) {
      const id = `answer-${n}-${i}`;
      await db.insert(aiObservations).values({
        id,
        runId: `run-${n}`,
        promptId: "prompt",
        engine: engines[i],
        branded: false,
        status: "completed",
        answerMarkdown: "Answer",
      });
      await db.insert(aiMatches).values({
        id,
        observationId: id,
        name: "OpenSEO",
        domain: "openseo.so",
        own: true,
        ...answer,
      });
    }
  }

  /** Rank checks of "seo tools": the day and the positions on both devices. */
  async function seedRankChecks(
    checks: [n: number, desktop: number | null, mobile: number | null][],
    domain = "openseo.so",
  ) {
    await db.insert(rankTrackingConfigs).values({
      id: domain,
      projectId: "project",
      domain,
      serpDepth: 20,
    });
    await db.insert(rankTrackingKeywords).values({
      id: `keyword-${domain}`,
      configId: domain,
      keyword: "seo tools",
    });
    for (const [n, desktop, mobile] of checks) {
      await db.insert(rankCheckRuns).values({
        id: `${domain}-${n}`,
        configId: domain,
        projectId: "project",
        status: "completed",
        startedAt: toRankTrackingTimestamp(new Date(day(n))),
      });
      await db.insert(rankSnapshots).values(
        ([desktop, mobile] as const).map((position, i) => ({
          runId: `${domain}-${n}`,
          trackingKeywordId: `keyword-${domain}`,
          keyword: "seo tools",
          device: i === 0 ? ("desktop" as const) : ("mobile" as const),
          position,
        })),
      );
    }
  }

  const actions = (projectId = "project") =>
    db
      .select()
      .from(growthActions)
      .where(eq(growthActions.projectId, projectId))
      .orderBy(asc(growthActions.dedupeKey));

  const statuses = async (projectId?: string) =>
    Object.fromEntries(
      (await actions(projectId)).map((row) => [row.dedupeKey, row.status]),
    );

  const sources = (dedupeKey: string) =>
    db
      .select({
        state: growthActionSources.state,
        lastSeenAt: growthActionSources.lastSeenAt,
      })
      .from(growthActionSources)
      .innerJoin(
        growthActions,
        eq(growthActions.id, growthActionSources.actionId),
      )
      .where(eq(growthActions.dedupeKey, dedupeKey));

  /** One action of `project`, with "still detected" derived as T009 says. */
  async function action(dedupeKey: string) {
    const row = (await actions()).find((a) => a.dedupeKey === dedupeKey);
    if (!row) throw new Error(`no action ${dedupeKey}`);
    const open = (await sources(dedupeKey)).some((s) => s.state === "open");
    const stillDetected =
      (row.status === "done" || row.status === "measured") &&
      open &&
      (row.detectedAt ?? "") > (row.doneAt ?? "") &&
      row.problemResolvedAt === null;
    return { ...row, stillDetected };
  }

  async function syncAt(
    n: number,
    projectId = "project",
    actor: Parameters<typeof syncActions>[1] = SYSTEM_ACTOR,
  ) {
    vi.setSystemTime(day(n));
    await syncActions(projectId, actor);
  }

  /** The status history after creation, oldest first, as `to:reason`. */
  async function moves(dedupeKey: string) {
    const rows = await db
      .select()
      .from(growthActionEvents)
      .where(eq(growthActionEvents.actionId, (await action(dedupeKey)).id))
      .orderBy(asc(growthActionEvents.createdAt), sql`rowid`);
    return rows.flatMap((event) =>
      event.fromStatus ? [`${event.toStatus}:${event.reason}`] : [],
    );
  }

  /** What a user's status change on a given day leaves on the action row. */
  const userSets = (
    dedupeKey: string,
    status: GrowthActionStatus,
    n: number,
    projectId = "project",
  ) =>
    db
      .update(growthActions)
      .set({
        status,
        lastEventId: crypto.randomUUID(),
        doneAt: status === "done" || status === "measured" ? day(n) : null,
        dismissedOpportunity:
          status === "dismissed" ? sql`system_opportunity` : null,
      })
      .where(
        and(
          eq(growthActions.projectId, projectId),
          eq(growthActions.dedupeKey, dedupeKey),
        ),
      );

  /** Every stored row, to prove that nothing was added, changed or removed. */
  const dump = async () => ({
    actions: await db.select().from(growthActions),
    sources: await db.select().from(growthActionSources),
    targets: await db.select().from(growthActionTargets),
    evidence: await db.select().from(growthActionEvidence),
    events: await db.select().from(growthActionEvents),
  });

  /** An imported action in status `from` sees `change` and follows `outcome`. */
  async function expectOutcome(input: {
    key: string;
    from: GrowthActionStatus;
    change: () => Promise<unknown>;
    outcome: string;
  }) {
    await syncAt(2);
    await userSets(input.key, input.from, 3);

    await input.change();
    await syncAt(9);

    const history = OUTCOMES[input.outcome][input.from] ?? [];
    expect(await moves(input.key)).toEqual(history);
    const automatic = history.at(-1) === DONE;
    const row = await action(input.key);
    expect(row).toMatchObject({
      status: history.at(-1)?.split(":")[0] ?? input.from,
      problemResolvedAt: input.outcome === "resolved" ? day(9) : null,
      returnReason: input.outcome === "returned" ? "reappeared" : null,
      resolvedAutomatically: automatic,
    });
    if (automatic) expect(row.doneAt).toBe(day(9));
  }

  return {
    exec,
    audit,
    seedPrompt,
    seedWrite,
    seedAnswers,
    seedRankChecks,
    actions,
    statuses,
    sources,
    action,
    syncAt,
    moves,
    userSets,
    dump,
    expectOutcome,
  };
}
