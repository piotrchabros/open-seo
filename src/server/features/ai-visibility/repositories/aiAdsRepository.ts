import { and, asc, desc, eq, gte, isNotNull, lt, min, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  aiObservations,
  aiPrompts,
  aiRuns,
  aiSponsoredPlacements,
} from "@/db/schema";
import type { AiEngine } from "@/shared/ai-visibility";

interface AdsWindow {
  projectId: string;
  engine: AiEngine;
  /** Inclusive ISO instant. */
  start: string;
  /** Exclusive ISO instant. */
  end: string;
}

// Ads are dated by when the answer was collected, not by the run's created_at.
// Only collections with an answer count: ads show "alongside tracked prompt answers".
function windowFilters(w: AdsWindow) {
  return [
    eq(aiRuns.projectId, w.projectId),
    eq(aiObservations.engine, w.engine),
    eq(aiObservations.status, "completed"),
    gte(aiObservations.collectedAt, w.start),
    lt(aiObservations.collectedAt, w.end),
    isNotNull(aiObservations.answerMarkdown),
  ];
}

/** Per prompt: answers whose ads were collected, and those that showed ads. */
export async function listPromptAdCoverage(w: AdsWindow) {
  // A boolean column is used bare as a condition (0/1 in SQLite, boolean in
  // Postgres), so `ads_collected = 1` would fail on Postgres.
  const count = (condition: ReturnType<typeof sql>) =>
    sql<number>`COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END), 0)`.mapWith(
      Number,
    );

  return db
    .select({
      promptId: aiPrompts.id,
      text: aiPrompts.text,
      topic: aiPrompts.topic,
      collected: count(sql`${aiObservations.adsCollected} IS NOT NULL`),
      monetized: count(sql`${aiObservations.adsCollected}`),
    })
    .from(aiObservations)
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(and(...windowFilters(w)))
    .groupBy(aiPrompts.id, aiPrompts.text, aiPrompts.topic);
}

/** Sponsored placements shown in the window, newest first. */
export async function listPlacements(w: AdsWindow) {
  return db
    .select({
      id: aiSponsoredPlacements.id,
      collectedAt: aiObservations.collectedAt,
      promptId: aiPrompts.id,
      prompt: aiPrompts.text,
      topic: aiPrompts.topic,
      advertiserDomain: aiSponsoredPlacements.advertiserDomain,
      advertiserName: aiSponsoredPlacements.advertiserName,
      title: aiSponsoredPlacements.title,
      url: aiSponsoredPlacements.url,
      kind: aiSponsoredPlacements.kind,
      position: aiSponsoredPlacements.position,
    })
    .from(aiSponsoredPlacements)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, aiSponsoredPlacements.observationId),
    )
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .innerJoin(aiPrompts, eq(aiPrompts.id, aiObservations.promptId))
    .where(and(...windowFilters(w)))
    .orderBy(
      desc(aiObservations.collectedAt),
      asc(aiSponsoredPlacements.position),
    )
    .limit(5000);
}

/** First time each advertiser was seen in the project, across all engines. */
export async function listAdvertiserFirstSeen(projectId: string) {
  return db
    .select({
      advertiserDomain: aiSponsoredPlacements.advertiserDomain,
      firstSeen: min(aiObservations.collectedAt),
    })
    .from(aiSponsoredPlacements)
    .innerJoin(
      aiObservations,
      eq(aiObservations.id, aiSponsoredPlacements.observationId),
    )
    .innerJoin(aiRuns, eq(aiRuns.id, aiObservations.runId))
    .where(
      and(
        eq(aiRuns.projectId, projectId),
        isNotNull(aiObservations.answerMarkdown),
      ),
    )
    .groupBy(aiSponsoredPlacements.advertiserDomain);
}
