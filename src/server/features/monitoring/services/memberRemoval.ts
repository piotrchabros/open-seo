import { MonitoringSetupRepository } from "../repositories/MonitoringSetupRepository";
import { sendSystemNotification } from "./monitoringNotifications";

/**
 * FR-059: a member who leaves stops being responsible, subscribed or
 * assigned. Monitored projects left without a responsible member warn the
 * organization's owners and admins in-app.
 */
export async function onMonitoringMemberRemoved(
  organizationId: string,
  userId: string,
) {
  const orphaned = await MonitoringSetupRepository.removeMember(
    organizationId,
    userId,
  );
  if (orphaned.length === 0) return;
  const admins = (
    await MonitoringSetupRepository.organizationAdmins(organizationId)
  ).filter((id) => id !== userId);
  for (const project of orphaned) {
    await sendSystemNotification({
      organizationId,
      projectId: project.id,
      userIds: admins,
      kind: "system",
      groupKey: `no_responsible:${project.id}:${userId}`,
    });
  }
}
