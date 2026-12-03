import { and, between, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { botHitDaily, botHits } from "@/db/schema";
import { UNVERIFIABLE_BOT_IDS } from "@/shared/ai-bots";
import type { DayRange } from "./TrafficRepository";

const hitsSum = sql<number>`sum(${botHitDaily.hits})`.mapWith(Number);

// Counted hits: verified ones, plus bots that publish no way to verify them.
// Bots whose verification failed (spoofed) stay out.
const dailyCounted = or(
  eq(botHitDaily.verified, true),
  inArray(botHitDaily.botId, [...UNVERIFIABLE_BOT_IDS]),
);
const hitCounted = or(
  eq(botHits.verified, true),
  inArray(botHits.botId, [...UNVERIFIABLE_BOT_IDS]),
);

// Counted daily rollups for a site, range and bot set.
function dailyWhere(siteId: string, range: DayRange, botIds: string[]) {
  return and(
    eq(botHitDaily.siteId, siteId),
    dailyCounted,
    between(botHitDaily.day, range.from, range.to),
    inArray(botHitDaily.botId, botIds),
  );
}

function hitBounds(range: DayRange) {
  return {
    from: `${range.from}T00:00:00.000Z`,
    to: `${range.to}T23:59:59.999Z`,
  };
}

async function hitsByDayAndBot(
  siteId: string,
  range: DayRange,
  botIds: string[],
) {
  if (botIds.length === 0) return [];
  return db
    .select({ day: botHitDaily.day, botId: botHitDaily.botId, hits: hitsSum })
    .from(botHitDaily)
    .where(dailyWhere(siteId, range, botIds))
    .groupBy(botHitDaily.day, botHitDaily.botId)
    .orderBy(botHitDaily.day);
}

async function topPages(
  siteId: string,
  range: DayRange,
  botIds: string[],
  limit: number,
) {
  if (botIds.length === 0) return [];
  return db
    .select({ path: botHitDaily.path, hits: hitsSum })
    .from(botHitDaily)
    .where(dailyWhere(siteId, range, botIds))
    .groupBy(botHitDaily.path)
    .orderBy(desc(hitsSum), botHitDaily.path)
    .limit(limit);
}

async function countUniquePages(
  siteId: string,
  range: DayRange,
  botIds: string[],
) {
  if (botIds.length === 0) return 0;
  const [row] = await db
    .select({
      count: sql<number>`count(distinct ${botHitDaily.path})`.mapWith(Number),
    })
    .from(botHitDaily)
    .where(dailyWhere(siteId, range, botIds));
  return row?.count ?? 0;
}

async function hitsByStatusClass(
  siteId: string,
  range: DayRange,
  botIds: string[],
) {
  if (botIds.length === 0) return [];
  return db
    .select({ statusClass: botHitDaily.statusClass, hits: hitsSum })
    .from(botHitDaily)
    .where(dailyWhere(siteId, range, botIds))
    .groupBy(botHitDaily.statusClass)
    .orderBy(botHitDaily.statusClass);
}

async function pageFetches(siteId: string, range: DayRange, botIds: string[]) {
  if (botIds.length === 0) return [];
  return db
    .select({
      path: botHitDaily.path,
      botId: botHitDaily.botId,
      hits: hitsSum,
      lastDay: sql<string>`max(${botHitDaily.day})`,
    })
    .from(botHitDaily)
    .where(dailyWhere(siteId, range, botIds))
    .groupBy(botHitDaily.path, botHitDaily.botId);
}

async function problemRows(
  siteId: string,
  range: DayRange,
  botIds: string[],
  limit: number,
) {
  if (botIds.length === 0) return [];
  const bounds = hitBounds(range);
  const hits = sql<number>`count(*)`.mapWith(Number);
  return db
    .select({
      botId: botHits.botId,
      path: botHits.path,
      status: botHits.status,
      redirectTo: botHits.redirectTo,
      hits,
      avgMs: sql<number | null>`avg(${botHits.responseMs})`.mapWith(Number),
      lastSeen: sql<string>`max(${botHits.ts})`,
    })
    .from(botHits)
    .where(
      and(
        eq(botHits.siteId, siteId),
        hitCounted,
        gte(botHits.status, 300),
        between(botHits.ts, bounds.from, bounds.to),
        inArray(botHits.botId, botIds),
      ),
    )
    .groupBy(botHits.botId, botHits.path, botHits.status, botHits.redirectTo)
    .orderBy(desc(hits))
    .limit(limit);
}

// Counted hits and 4xx/5xx hits per path, for checking that a path recovered.
async function hitsByPath(
  siteId: string,
  range: DayRange,
  botIds: string[],
  paths: string[],
) {
  if (botIds.length === 0 || paths.length === 0) return [];
  const bounds = hitBounds(range);
  return db
    .select({
      path: botHits.path,
      hits: sql<number>`count(*)`.mapWith(Number),
      errors:
        sql<number>`sum(case when ${botHits.status} >= 400 then 1 else 0 end)`.mapWith(
          Number,
        ),
    })
    .from(botHits)
    .where(
      and(
        eq(botHits.siteId, siteId),
        hitCounted,
        between(botHits.ts, bounds.from, bounds.to),
        inArray(botHits.botId, botIds),
        inArray(botHits.path, paths),
      ),
    )
    .groupBy(botHits.path);
}

async function lastFetchByPathAndBot(
  siteId: string,
  range: DayRange,
  botIds: string[],
) {
  if (botIds.length === 0) return [];
  const bounds = hitBounds(range);
  return db
    .select({
      path: botHits.path,
      botId: botHits.botId,
      lastAt: sql<string>`max(${botHits.ts})`,
    })
    .from(botHits)
    .where(
      and(
        eq(botHits.siteId, siteId),
        hitCounted,
        between(botHits.ts, bounds.from, bounds.to),
        inArray(botHits.botId, botIds),
      ),
    )
    .groupBy(botHits.path, botHits.botId);
}

async function latestHit(siteId: string, botIds: string[]) {
  if (botIds.length === 0) return null;
  const [row] = await db
    .select({ ts: botHits.ts, botId: botHits.botId, path: botHits.path })
    .from(botHits)
    .where(
      and(
        eq(botHits.siteId, siteId),
        hitCounted,
        inArray(botHits.botId, botIds),
      ),
    )
    .orderBy(desc(botHits.ts), desc(botHits.id))
    .limit(1);
  return row ?? null;
}

async function listHits(
  siteId: string,
  opts: {
    range: DayRange;
    botIds?: string[];
    statusClass?: number;
    cursor?: { ts: string; id: string };
    limit: number;
  },
) {
  if (opts.botIds?.length === 0) return [];
  const bounds = hitBounds(opts.range);
  const { cursor, statusClass } = opts;
  return db
    .select({
      id: botHits.id,
      ts: botHits.ts,
      botId: botHits.botId,
      verified: botHits.verified,
      path: botHits.path,
      status: botHits.status,
      redirectTo: botHits.redirectTo,
      responseMs: botHits.responseMs,
    })
    .from(botHits)
    .where(
      and(
        eq(botHits.siteId, siteId),
        between(botHits.ts, bounds.from, bounds.to),
        opts.botIds ? inArray(botHits.botId, opts.botIds) : undefined,
        statusClass === undefined
          ? undefined
          : between(botHits.status, statusClass * 100, statusClass * 100 + 99),
        cursor
          ? or(
              lt(botHits.ts, cursor.ts),
              and(eq(botHits.ts, cursor.ts), lt(botHits.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(botHits.ts), desc(botHits.id))
    .limit(opts.limit);
}

async function lastVisitByPathAndBot(
  siteId: string,
  opts: { sinceDay: string | null; botIds?: string[] },
) {
  if (opts.botIds?.length === 0) return [];
  return db
    .select({
      path: botHitDaily.path,
      botId: botHitDaily.botId,
      lastDay: sql<string>`max(${botHitDaily.day})`,
    })
    .from(botHitDaily)
    .where(
      and(
        eq(botHitDaily.siteId, siteId),
        dailyCounted,
        opts.sinceDay ? gte(botHitDaily.day, opts.sinceDay) : undefined,
        opts.botIds ? inArray(botHitDaily.botId, opts.botIds) : undefined,
      ),
    )
    .groupBy(botHitDaily.path, botHitDaily.botId);
}

/** @public */
export const TrafficAggregatesRepository = {
  hitsByDayAndBot,
  topPages,
  countUniquePages,
  hitsByStatusClass,
  pageFetches,
  problemRows,
  hitsByPath,
  lastFetchByPathAndBot,
  latestHit,
  listHits,
  lastVisitByPathAndBot,
};
