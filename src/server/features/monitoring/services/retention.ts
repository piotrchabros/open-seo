import { RetentionRepository } from "../repositories/RetentionRepository";

const HISTORY_MONTHS = 13;
const NOTIFICATION_DAYS = 90;

/** Deletes monitoring history past its retention (FR-024). */
export async function purgeMonitoringHistory(now = new Date()) {
  const history = new Date(now);
  history.setUTCMonth(history.getUTCMonth() - HISTORY_MONTHS);
  await RetentionRepository.purgeHistoryBefore(history.toISOString());
  await RetentionRepository.purgeNotificationsBefore(
    new Date(now.getTime() - NOTIFICATION_DAYS * 86_400_000).toISOString(),
  );
}
