import { and, eq, getTableColumns, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import {
  contentKeywordFetches,
  contentKeywordPages,
  contentKeywordSources,
  contentTopicBuilds,
  contentTopicKeywords,
  contentTopics,
  growthSettings,
  keywordMetrics,
} from "@/db/schema";
import {
  addFanOutKeyword,
  mergeTopics,
  placeKeywords,
  setCannibalizationDays,
  updateTopicRow,
} from "@/server/features/content-plan/repositories/topicDecisionWrites";
import {
  addKeywords,
  saveGrouping,
  savePurchase,
  saveScores,
  saveSearchData,
} from "@/server/features/content-plan/repositories/topicWrites";
import type {
  Market,
  StoredKeyword,
  StoredPage,
  StoredSource,
  StoredTopic,
} from "@/server/features/content-plan/types";
import { AppError } from "@/server/lib/errors";
import { KEYWORD_INTENTS } from "@/types/schemas/contentPlan";

type BuildRow = typeof contentTopicBuilds.$inferSelect;
type NewBuild = typeof contentTopicBuilds.$inferInsert;

const builds = contentTopicBuilds;
const kw = contentTopicKeywords;
const DEFAULT_CANNIBALIZATION_DAYS = 90;

async function createBuild(row: NewBuild): Promise<void> {
  try {
    await db.insert(builds).values(row);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const active = await getActiveBuild(row.projectId);
    throw new AppError(
      "CONFLICT",
      `A topic build is already running (${active?.id ?? "unknown"}).`,
    );
  }
}

async function getActiveBuild(projectId: string): Promise<BuildRow | null> {
  const [row] = await db
    .select()
    .from(builds)
    .where(
      and(
        eq(builds.projectId, projectId),
        inArray(builds.status, ["queued", "running"]),
      ),
    );
  return row ?? null;
}

async function getLatestBuild(projectId: string): Promise<BuildRow | null> {
  const [row] = await db
    .select()
    .from(builds)
    .where(eq(builds.projectId, projectId))
    .orderBy(sql`${builds.createdAt} desc`)
    .limit(1);
  return row ?? null;
}

async function getBuild(
  projectId: string,
  buildId: string,
): Promise<BuildRow | null> {
  const [row] = await db
    .select()
    .from(builds)
    .where(and(eq(builds.projectId, projectId), eq(builds.id, buildId)));
  return row ?? null;
}

/** queued to running; null when the build is not queued. */
async function markBuildRunning(
  projectId: string,
  buildId: string,
): Promise<BuildRow | null> {
  const [row] = await db
    .update(builds)
    .set({ status: "running" })
    .where(
      and(
        eq(builds.projectId, projectId),
        eq(builds.id, buildId),
        eq(builds.status, "queued"),
      ),
    )
    .returning();
  return row ?? null;
}

/** Only a queued or running build can finish; false when it already has. */
async function finishBuild(
  projectId: string,
  buildId: string,
  result: Pick<
    BuildRow,
    "status" | "partialReason" | "error" | "keywordCount" | "completedAt"
  >,
): Promise<boolean> {
  const rows = await db
    .update(builds)
    .set(result)
    .where(
      and(
        eq(builds.projectId, projectId),
        eq(builds.id, buildId),
        inArray(builds.status, ["queued", "running"]),
      ),
    )
    .returning({ id: builds.id });
  return rows.length > 0;
}

async function getCannibalizationDays(projectId: string): Promise<number> {
  const [row] = await db
    .select({ days: growthSettings.cannibalizationDays })
    .from(growthSettings)
    .where(eq(growthSettings.projectId, projectId));
  return row?.days ?? DEFAULT_CANNIBALIZATION_DAYS;
}

function listTopics(projectId: string): Promise<StoredTopic[]> {
  return db
    .select()
    .from(contentTopics)
    .where(eq(contentTopics.projectId, projectId));
}

/** SQLite timestamps are "YYYY-MM-DD HH:MM:SS" in UTC. */
function toIso(value: string | null): string | null {
  if (!value) return null;
  return value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
}

/** Keywords with the metrics of one market joined in. */
async function listKeywords(
  projectId: string,
  market: Market,
): Promise<StoredKeyword[]> {
  const rows = await db
    .select({
      ...getTableColumns(kw),
      searchVolume: keywordMetrics.searchVolume,
      keywordDifficulty: keywordMetrics.keywordDifficulty,
      intent: keywordMetrics.intent,
      metricsFetchedAt: keywordMetrics.fetchedAt,
    })
    .from(kw)
    .leftJoin(
      keywordMetrics,
      and(
        eq(keywordMetrics.projectId, kw.projectId),
        eq(keywordMetrics.keyword, kw.keyword),
        eq(keywordMetrics.locationCode, market.locationCode),
        eq(keywordMetrics.languageCode, market.languageCode),
      ),
    )
    .where(eq(kw.projectId, projectId));
  return rows.map((row) => ({
    ...row,
    intent: KEYWORD_INTENTS.find((i) => i === row.intent) ?? "unknown",
    metricsFetchedAt: toIso(row.metricsFetchedAt),
  }));
}

function listSources(projectId: string): Promise<StoredSource[]> {
  return db
    .select(getTableColumns(contentKeywordSources))
    .from(contentKeywordSources)
    .innerJoin(kw, eq(kw.id, contentKeywordSources.keywordId))
    .where(eq(kw.projectId, projectId));
}

/** The topic of every keyword that has a fan_out source. */
function listFanOutTopics(projectId: string) {
  return db
    .selectDistinct({
      keyword: kw.keyword,
      id: contentTopics.id,
      name: contentTopics.name,
      status: contentTopics.status,
    })
    .from(contentKeywordSources)
    .innerJoin(kw, eq(kw.id, contentKeywordSources.keywordId))
    .innerJoin(contentTopics, eq(contentTopics.id, kw.topicId))
    .where(
      and(
        eq(kw.projectId, projectId),
        eq(contentKeywordSources.source, "fan_out"),
      ),
    );
}

function listPages(projectId: string): Promise<StoredPage[]> {
  return db
    .select(getTableColumns(contentKeywordPages))
    .from(contentKeywordPages)
    .innerJoin(kw, eq(kw.id, contentKeywordPages.keywordId))
    .where(eq(kw.projectId, projectId));
}

/** Competitor domains fetched in this market since `since`. */
async function listFreshFetches(
  projectId: string,
  market: Market,
  since: Date,
): Promise<string[]> {
  const rows = await db
    .select({ domain: contentKeywordFetches.competitorDomain })
    .from(contentKeywordFetches)
    .where(
      and(
        eq(contentKeywordFetches.projectId, projectId),
        eq(contentKeywordFetches.locationCode, market.locationCode),
        eq(contentKeywordFetches.languageCode, market.languageCode),
        gte(contentKeywordFetches.fetchedAt, since.toISOString()),
      ),
    );
  return rows.map((row) => row.domain);
}

export const ContentTopicRepository = {
  createBuild,
  getActiveBuild,
  getLatestBuild,
  getBuild,
  markBuildRunning,
  finishBuild,
  getCannibalizationDays,
  listTopics,
  listKeywords,
  listSources,
  listFanOutTopics,
  listPages,
  listFreshFetches,
  addKeywords,
  saveSearchData,
  savePurchase,
  saveGrouping,
  saveScores,
  setCannibalizationDays,
  updateTopicRow,
  placeKeywords,
  mergeTopics,
  addFanOutKeyword,
};
