import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  min,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { chunk, sortBy } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  growthActionBaselines,
  growthActionMeasurements,
  growthActions,
  growthActionTargets,
  gscConnections,
  projects,
  rankCheckRuns,
  rankSnapshots,
  rankTrackingConfigs,
  rankTrackingKeywords,
} from "@/db/schema";
import { toRankTrackingTimestamp } from "@/server/features/rank-tracking/rankTrackingTimestamps";
import { bareDomain } from "@/shared/rank-tracking";
import type { IMPACT_METRICS } from "@/types/schemas/growthActions";
import {
  awaitsMeasuredStatus,
  hasDueMeasurement,
} from "./ImpactComparisonRepository";
import { atEvent, type Tx } from "./growthActionSourceWrites";

/** What a capture knows about one target, metric and checkpoint. */
export type BeforeValue = Pick<
  typeof growthActionMeasurements.$inferSelect,
  | "targetId"
  | "targetKey"
  | "targetLabel"
  | "weeks"
  | "metric"
  | "beforeFrom"
  | "beforeTo"
  | "afterFrom"
  | "afterTo"
  | "beforeValue"
  | "beforeSample"
  | "reason"
  | "dueAt"
>;

const SEARCH_METRICS: (typeof IMPACT_METRICS)[number][] = [
  "gsc_clicks",
  "gsc_impressions",
  "gsc_position",
];
// D1 caps a statement at 100 bound parameters; a measurement binds 14.
const MEASUREMENTS_PER_INSERT = 6;

/**
 * Replaces the action's baseline in the batch that completes it, with three
 * statements (`batchPlans` counts them). Writes nothing when the action did not
 * get this event as its latest one. The old baseline is closed before its rows:
 * `saveMeasurements` takes the same lock first, so its rows are either seen here
 * or never written.
 */
export function baselineStatements(
  tx: Tx,
  input: { actionId: string; eventId: string; now: string },
): Promise<unknown>[] {
  const b = growthActionBaselines;
  const m = growthActionMeasurements;
  const isCurrent = exists(
    tx
      .select({ id: growthActions.id })
      .from(growthActions)
      .where(atEvent(input.actionId, input.eventId)),
  );
  return [
    tx
      .update(b)
      .set({ supersededAt: input.now })
      .where(
        and(eq(b.actionId, input.actionId), isNull(b.supersededAt), isCurrent),
      ),
    tx
      .update(m)
      .set({ status: "not_enough_data", reason: "reopened" })
      .where(
        and(
          inArray(
            m.baselineId,
            tx
              .select({ id: b.id })
              .from(b)
              .where(
                and(eq(b.actionId, input.actionId), isNotNull(b.supersededAt)),
              ),
          ),
          eq(m.status, "pending"),
          isCurrent,
        ),
      ),
    // Keys must follow the table's column order. The completion event's id
    // serves as the baseline's id.
    tx.insert(b).select(
      tx
        .select({
          id: growthActions.lastEventId,
          actionId: growthActions.id,
          // Postgres cannot type a bound value in a SELECT list.
          doneAt: sql<string>`cast(${input.now} as text)`.as("done_at"),
          searchFinalizedAt: sql<null>`null`.as("search_finalized_at"),
          supersededAt: sql<null>`null`.as("superseded_at"),
        })
        .from(growthActions)
        .where(atEvent(input.actionId, input.eventId)),
    ),
  ];
}

/** Baselines without any measurement, one row per target of their action. */
async function listMissing(projectId: string) {
  return db
    .select({
      baselineId: growthActionBaselines.id,
      doneAt: growthActionBaselines.doneAt,
      projectDomain: projects.domain,
      target: getTableColumns(growthActionTargets),
    })
    .from(growthActionBaselines)
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionBaselines.actionId),
    )
    .innerJoin(projects, eq(projects.id, growthActions.projectId))
    .innerJoin(
      growthActionTargets,
      eq(growthActionTargets.actionId, growthActions.id),
    )
    .where(
      and(
        eq(growthActions.projectId, projectId),
        isNull(growthActionBaselines.supersededAt),
        hasNoMeasurement(),
      ),
    )
    .orderBy(
      asc(growthActionBaselines.doneAt),
      asc(growthActionBaselines.id),
      asc(growthActionTargets.targetKey),
    );
}

/** Pending page rows whose Search Console values are not final yet. */
async function listSearchPending(projectId: string) {
  return db
    .select({
      ...getTableColumns(growthActionMeasurements),
      doneAt: growthActionBaselines.doneAt,
    })
    .from(growthActionMeasurements)
    .innerJoin(
      growthActionBaselines,
      eq(growthActionBaselines.id, growthActionMeasurements.baselineId),
    )
    .innerJoin(
      growthActions,
      eq(growthActions.id, growthActionBaselines.actionId),
    )
    .where(
      and(
        eq(growthActions.projectId, projectId),
        isNull(growthActionBaselines.supersededAt),
        awaitsSearchValues(),
        isPendingSearchRow(),
      ),
    )
    .orderBy(
      asc(growthActionBaselines.doneAt),
      asc(growthActionBaselines.id),
      asc(growthActionMeasurements.targetKey),
    );
}

/**
 * Projects with a baseline to repair, Search Console values to fetch, a
 * measurement that came due or a done action to mark measured, latest
 * completion first. Fetching needs a connection; the rest does not.
 */
async function listDueProjects(limit: number) {
  const b = growthActionBaselines;
  return db
    .select({
      projectId: projects.id,
      organizationId: projects.organizationId,
    })
    .from(b)
    .innerJoin(growthActions, eq(growthActions.id, b.actionId))
    .innerJoin(projects, eq(projects.id, growthActions.projectId))
    .leftJoin(gscConnections, eq(gscConnections.projectId, projects.id))
    .where(
      and(
        isNull(projects.archivedAt),
        isNull(b.supersededAt),
        or(
          and(
            hasNoMeasurement(),
            exists(
              db
                .select({ id: growthActionTargets.id })
                .from(growthActionTargets)
                .where(eq(growthActionTargets.actionId, b.actionId)),
            ),
          ),
          and(
            isNotNull(gscConnections.id),
            awaitsSearchValues(),
            exists(
              db
                .select({ id: growthActionMeasurements.id })
                .from(growthActionMeasurements)
                .where(
                  and(
                    eq(growthActionMeasurements.baselineId, b.id),
                    isPendingSearchRow(),
                  ),
                ),
            ),
          ),
          hasDueMeasurement(new Date().toISOString()),
          awaitsMeasuredStatus(),
        ),
      ),
    )
    .groupBy(projects.id, projects.organizationId)
    .orderBy(desc(max(b.doneAt)), asc(projects.id))
    .limit(limit);
}

function hasNoMeasurement() {
  return notExists(
    db
      .select({ id: growthActionMeasurements.id })
      .from(growthActionMeasurements)
      .where(eq(growthActionMeasurements.baselineId, growthActionBaselines.id)),
  );
}

// Pending rows bound the retries: they close once the search grace has passed.
function awaitsSearchValues() {
  return isNull(growthActionBaselines.searchFinalizedAt);
}

function isPendingSearchRow() {
  return and(
    eq(growthActionMeasurements.status, "pending"),
    inArray(growthActionMeasurements.metric, SEARCH_METRICS),
  );
}

/**
 * Upserts the before-values of one baseline in one batch, and marks its search
 * values final when `searchFinalizedAt` is set. A superseded baseline and a row
 * that is no longer pending stay as they are. A null `beforeSample` means "not
 * looked up" and keeps the stored value and sample.
 */
async function saveMeasurements(input: {
  projectId: string;
  baselineId: string;
  rows: BeforeValue[];
  searchFinalizedAt: string | null;
}): Promise<void> {
  const b = growthActionBaselines;
  const m = growthActionMeasurements;
  const isOpen = and(
    eq(b.id, input.baselineId),
    isNull(b.supersededAt),
    inArray(
      b.actionId,
      db
        .select({ id: growthActions.id })
        .from(growthActions)
        .where(eq(growthActions.projectId, input.projectId)),
    ),
  );
  const rows = sortBy(
    input.rows,
    (row) => row.targetKey,
    (row) => row.metric,
    (row) => row.weeks,
  );
  await runBatch((tx) => [
    // Also runs when it changes nothing: on Postgres it locks the baseline
    // against a concurrent completion, see `baselineStatements`.
    tx
      .update(b)
      .set({
        searchFinalizedAt: sql`coalesce(${input.searchFinalizedAt}, ${b.searchFinalizedAt})`,
      })
      .where(isOpen),
    ...chunk(rows, MEASUREMENTS_PER_INSERT).map((part) => {
      const values = part.map(
        (row) =>
          sql`(${crypto.randomUUID()}, ${row.targetId}, ${row.targetKey}, ${row.targetLabel}, ${row.weeks}, ${row.metric}, ${row.beforeFrom}, ${row.beforeTo}, ${row.afterFrom}, ${row.afterTo}, ${row.beforeValue}, ${row.beforeSample}, ${row.reason}, ${row.dueAt})`,
      );
      // Both dialects name the columns of VALUES column1, column2 and so on.
      // The output must follow the table's column order. The join to the
      // target leaves `target_id` null when the target was deleted meanwhile.
      return tx
        .insert(m)
        .select(
          sql`select v.column1, ${b.id}, ${growthActionTargets.id}, v.column3, v.column4,
            cast(v.column5 as integer), v.column6, v.column7, v.column8, v.column9, v.column10,
            cast(v.column11 as double precision), cast(v.column12 as integer), null, null,
            'pending', v.column13, v.column14, null
          from (values ${sql.join(values, sql`, `)}) as v
          inner join ${b} on ${isOpen}
          left join ${growthActionTargets} on ${growthActionTargets.id} = v.column2
            and ${growthActionTargets.actionId} = ${b.actionId}
          where true`,
        )
        .onConflictDoUpdate({
          target: [m.baselineId, m.weeks, m.metric, m.targetKey],
          set: {
            beforeValue: sql`case when excluded.before_sample is null then ${m.beforeValue} else excluded.before_value end`,
            beforeSample: sql`coalesce(excluded.before_sample, ${m.beforeSample})`,
            reason: sql`excluded.reason`,
          },
          setWhere: eq(m.status, "pending"),
        });
    }),
  ]);
}

/** The action's current baseline, or null while it has no measurements. */
async function getBaseline(projectId: string, actionId: string) {
  const b = growthActionBaselines;
  const m = growthActionMeasurements;
  const rows = await db
    .select({
      doneAt: b.doneAt,
      searchFinalizedAt: b.searchFinalizedAt,
      value: {
        targetLabel: m.targetLabel,
        metric: m.metric,
        weeks: m.weeks,
        beforeValue: m.beforeValue,
        beforeSample: m.beforeSample,
      },
    })
    .from(b)
    .innerJoin(growthActions, eq(growthActions.id, b.actionId))
    .innerJoin(m, eq(m.baselineId, b.id))
    .where(
      and(
        eq(growthActions.projectId, projectId),
        eq(b.actionId, actionId),
        isNull(b.supersededAt),
      ),
    )
    .orderBy(asc(m.targetKey), asc(m.metric), asc(m.weeks));
  const [first] = rows;
  if (!first) return null;
  return {
    doneAt: first.doneAt,
    searchFinalizedAt: first.searchFinalizedAt,
    values: rows.map((row) => row.value),
  };
}

/**
 * One row per completed rank check that covered the keyword and started in
 * [start, end), oldest first. `position` is the best over all devices,
 * null when the check did not find the site. Trackers of other domains, such as
 * a competitor's, do not count, so a project without a domain has no checks.
 * Goes through the tracked keyword to use the snapshot index, so a keyword no
 * longer tracked has no checks.
 */
async function listRankChecks(input: {
  projectId: string;
  projectDomain: string | null;
  keyword: string;
  start: Date;
  end: Date;
}) {
  const { keyword } = input;
  return db
    .select({
      startedAt: rankCheckRuns.startedAt,
      position: min(rankSnapshots.position),
    })
    .from(rankCheckRuns)
    .innerJoin(
      rankTrackingConfigs,
      and(
        eq(rankTrackingConfigs.id, rankCheckRuns.configId),
        eq(rankTrackingConfigs.domain, bareDomain(input.projectDomain ?? "")),
      ),
    )
    .innerJoin(
      rankTrackingKeywords,
      and(
        eq(rankTrackingKeywords.configId, rankCheckRuns.configId),
        // Trackers store lowercase unless the keyword is case-sensitive.
        inArray(rankTrackingKeywords.keyword, [keyword, keyword.toLowerCase()]),
      ),
    )
    .innerJoin(
      rankSnapshots,
      and(
        eq(rankSnapshots.runId, rankCheckRuns.id),
        eq(rankSnapshots.trackingKeywordId, rankTrackingKeywords.id),
      ),
    )
    .where(
      and(
        eq(rankCheckRuns.projectId, input.projectId),
        eq(rankCheckRuns.status, "completed"),
        gte(rankCheckRuns.startedAt, toRankTrackingTimestamp(input.start)),
        lt(rankCheckRuns.startedAt, toRankTrackingTimestamp(input.end)),
      ),
    )
    .groupBy(rankCheckRuns.id, rankCheckRuns.startedAt)
    .orderBy(asc(rankCheckRuns.startedAt));
}

export const ImpactRepository = {
  listMissing,
  listSearchPending,
  listDueProjects,
  saveMeasurements,
  getBaseline,
  listRankChecks,
};
