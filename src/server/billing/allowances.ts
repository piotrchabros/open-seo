import { and, count, eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/isUniqueViolation";
import { runBatch } from "@/db/runBatch";
import { usageAllowanceClaims } from "@/db/schema";
import { AppError } from "@/server/lib/errors";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { limitFor, type GrowthAllowance } from "@/shared/growth-limits";
import { getPaidPlanId } from "./subscription";

const LABEL: Record<GrowthAllowance, string> = {
  readiness_url: "readiness URL checks",
  brand_analysis: "brand analyses",
  article: "articles",
  schema_site_page: "schema page checks",
};

// UTC billing month, YYYY-MM.
function currentPeriod() {
  return new Date().toISOString().slice(0, 7);
}

function nextPeriodStart() {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  ).toISOString();
}

async function takenSlots(
  organizationId: string,
  allowance: GrowthAllowance,
  period: string,
) {
  const rows = await db
    .select({ slot: usageAllowanceClaims.slot })
    .from(usageAllowanceClaims)
    .where(
      and(
        eq(usageAllowanceClaims.organizationId, organizationId),
        eq(usageAllowanceClaims.allowance, allowance),
        eq(usageAllowanceClaims.period, period),
      ),
    );
  return new Set(rows.map((row) => row.slot));
}

function exhausted(allowance: GrowthAllowance, limit: number, used: number) {
  const resetsAt = nextPeriodStart();
  return new AppError(
    "ALLOWANCE_EXHAUSTED",
    `You've used all ${limit} ${LABEL[allowance]} for this month. The allowance resets on ${resetsAt.slice(0, 10)} (UTC).`,
    { limit: String(limit), used: String(used), resetsAt },
  );
}

/**
 * Admits one unit per subject id against this month's allowance, or throws
 * ALLOWANCE_EXHAUSTED and admits none. Off hosted there is no billing, so
 * nothing is written. Each subject id is one unit, so there is no separate
 * unit count.
 */
export async function claimAllowance(input: {
  organizationId: string;
  allowance: GrowthAllowance;
  subjectIds: string[];
}): Promise<void> {
  const { organizationId, allowance, subjectIds } = input;
  if (subjectIds.length === 0 || !(await isHostedServerAuthMode())) return;
  const limit = limitFor(allowance, await getPaidPlanId(organizationId), true);
  const period = currentPeriod();

  for (let attempt = 1; ; attempt++) {
    const taken = await takenSlots(organizationId, allowance, period);
    // Lowest free slots first, so slots released this month are reused.
    const free: number[] = [];
    for (let slot = 1; slot <= limit && free.length < subjectIds.length; slot++)
      if (!taken.has(slot)) free.push(slot);
    if (free.length < subjectIds.length)
      throw exhausted(allowance, limit, taken.size);

    const createdAt = new Date().toISOString();
    try {
      // One row per statement keeps each under D1's bound-parameter cap.
      await runBatch((tx) =>
        free.map((slot, i) =>
          tx.insert(usageAllowanceClaims).values({
            id: crypto.randomUUID(),
            organizationId,
            allowance,
            period,
            slot,
            subjectId: subjectIds[i],
            createdAt,
          }),
        ),
      );
      return;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // A concurrent claim took one of these slots; the batch wrote nothing.
      if (attempt === 2) {
        const used = (await takenSlots(organizationId, allowance, period)).size;
        throw exhausted(allowance, limit, used);
      }
    }
  }
}

/** Gives a subject's unit back, e.g. when its job failed before doing work. */
export async function releaseAllowance(input: {
  organizationId: string;
  allowance: GrowthAllowance;
  subjectId: string;
}): Promise<void> {
  await db
    .delete(usageAllowanceClaims)
    .where(
      and(
        eq(usageAllowanceClaims.organizationId, input.organizationId),
        eq(usageAllowanceClaims.allowance, input.allowance),
        eq(usageAllowanceClaims.subjectId, input.subjectId),
      ),
    );
}

/** `limit` null = unlimited. */
export async function getAllowanceUsage(
  organizationId: string,
  allowance: GrowthAllowance,
): Promise<{ used: number; limit: number | null; resetsAt: string }> {
  const resetsAt = nextPeriodStart();
  if (!(await isHostedServerAuthMode()))
    return { used: 0, limit: null, resetsAt };
  const [row] = await db
    .select({ used: count() })
    .from(usageAllowanceClaims)
    .where(
      and(
        eq(usageAllowanceClaims.organizationId, organizationId),
        eq(usageAllowanceClaims.allowance, allowance),
        eq(usageAllowanceClaims.period, currentPeriod()),
      ),
    );
  const limit = limitFor(allowance, await getPaidPlanId(organizationId), true);
  return { used: row?.used ?? 0, limit, resetsAt };
}

/** Refuses up front when no unit is left this month; claimAllowance still guards the race. No-op off hosted. */
export async function assertAllowanceLeft(
  organizationId: string,
  allowance: GrowthAllowance,
): Promise<void> {
  const { used, limit } = await getAllowanceUsage(organizationId, allowance);
  if (limit !== null && used >= limit) throw exhausted(allowance, limit, used);
}

/** Claims are kept 13 months, then purged by the daily maintenance cron. */
export async function purgeExpiredAllowanceClaims(): Promise<void> {
  const now = new Date();
  const cutoff = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, 1),
  )
    .toISOString()
    .slice(0, 7);
  await db
    .delete(usageAllowanceClaims)
    .where(lt(usageAllowanceClaims.period, cutoff));
}
