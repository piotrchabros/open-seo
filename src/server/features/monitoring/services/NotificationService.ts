import { isMonitoringEmailAvailable } from "@/server/email/loops";
import { AppError } from "@/server/lib/errors";
import type { NotificationPreferencesInput } from "@/types/schemas/monitoring";
import { NotificationRepository } from "../repositories/NotificationRepository";

// The caller's monitoring inbox and notification settings, per organization.

type Scope = { organizationId: string; userId: string };

const PAGE_SIZE = 30;

async function list(scope: Scope, cursor?: string) {
  const [page, unreadCount] = await Promise.all([
    NotificationRepository.listForUser({ ...scope, cursor, limit: PAGE_SIZE }),
    NotificationRepository.unreadCount(scope.organizationId, scope.userId),
  ]);
  return { ...page, unreadCount };
}

async function markRead(scope: Scope, ids: string[] | "all") {
  await NotificationRepository.markRead({
    ...scope,
    ids,
    at: new Date().toISOString(),
  });
  return {
    unreadCount: await NotificationRepository.unreadCount(
      scope.organizationId,
      scope.userId,
    ),
  };
}

async function getPreferences(scope: Scope) {
  const prefs = await NotificationRepository.getPreferences(
    scope.organizationId,
    scope.userId,
  );
  return { ...prefs, emailAvailable: isMonitoringEmailAvailable() };
}

async function savePreferences(
  scope: Scope,
  input: NotificationPreferencesInput,
) {
  const orgProjectIds = await NotificationRepository.organizationProjectIds(
    scope.organizationId,
  );
  const owned = new Set(orgProjectIds);
  if (input.subscribedProjectIds.some((id) => !owned.has(id))) {
    throw new AppError("NOT_FOUND", "Project not found.");
  }
  await NotificationRepository.savePreferences({
    ...scope,
    ...input,
    subscribedProjectIds: [...new Set(input.subscribedProjectIds)],
    orgProjectIds,
  });
  return getPreferences(scope);
}

export const NotificationService = {
  list,
  markRead,
  getPreferences,
  savePreferences,
};
