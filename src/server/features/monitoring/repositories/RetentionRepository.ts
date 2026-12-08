import { lt } from "drizzle-orm";
import { db } from "@/db";
import {
  backlinkChanges,
  metricSnapshots,
  monitorRuns,
  monitoringNotifications,
} from "@/db/schema";

// Global retention sweeps (FR-024): the deliberate exception to per-project
// scoping, run once a day by maintenance.

async function purgeHistoryBefore(cutoffIso: string) {
  await db
    .delete(metricSnapshots)
    .where(lt(metricSnapshots.collectedAt, cutoffIso));
  await db
    .delete(backlinkChanges)
    .where(lt(backlinkChanges.detectedAt, cutoffIso));
  // Snapshots and changes of a deleted run cascade with it.
  await db.delete(monitorRuns).where(lt(monitorRuns.startedAt, cutoffIso));
}

async function purgeNotificationsBefore(cutoffIso: string) {
  await db
    .delete(monitoringNotifications)
    .where(lt(monitoringNotifications.createdAt, cutoffIso));
}

export const RetentionRepository = {
  purgeHistoryBefore,
  purgeNotificationsBefore,
};
