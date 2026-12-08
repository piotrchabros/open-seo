import { purgeExpiredAllowanceClaims } from "@/server/billing/allowances";
import { startDueImpactCaptures } from "@/server/features/growth-actions/services/impactCapture";
import { syncDueActions } from "@/server/features/growth-actions/services/syncActions";
import { purgeMonitoringHistory } from "@/server/features/monitoring/services/retention";
import { sendWeeklyMonitoringDigest } from "@/server/features/monitoring/services/weeklyDigest";
import { KnowledgeService } from "@/server/features/knowledge/services/KnowledgeService";
import { TrafficService } from "@/server/features/traffic/services/TrafficService";
import { refreshBotIpRanges } from "@/server/lib/bot-verification";

// Runs at most once per UTC day off the 5-minute cron (Docker and Every App run
// only that one). Jobs must be idempotent: KV is eventually consistent, so two
// ticks can rarely both run. Later stories append their purge and sync jobs here.
const JOBS: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
  ["allowance claim purge", purgeExpiredAllowanceClaims],
  ["bot IP range refresh", refreshBotIpRanges],
  ["bot hit purge", TrafficService.purgeOldHits],
  ["sitemap sync", TrafficService.syncDueSitemaps],
  ["knowledge trash purge", KnowledgeService.purgeTrash],
  ["growth actions sync", syncDueActions],
  ["impact capture", startDueImpactCaptures],
  ["monitoring history purge", () => purgeMonitoringHistory()],
  ["monitoring weekly digest", () => sendWeeklyMonitoringDigest()],
];

export async function runDailyMaintenance(env: Pick<Env, "KV">): Promise<void> {
  const key = `daily-maintenance:${new Date().toISOString().slice(0, 10)}`;
  if (await env.KV.get(key)) return;
  // Marked before running, so a failing job waits for tomorrow instead of
  // retrying every tick.
  await env.KV.put(key, "1", { expirationTtl: 2 * 24 * 60 * 60 });
  for (const [label, job] of JOBS) {
    try {
      await job();
    } catch (err) {
      console.error(`[cron] Daily ${label} failed:`, err);
    }
  }
}
