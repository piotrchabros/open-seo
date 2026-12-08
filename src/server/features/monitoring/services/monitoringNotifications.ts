import {
  isMonitoringEmailAvailable,
  sendMonitoringAlertEmail,
} from "@/server/email/loops";
import { listAssignableMembers } from "@/server/features/growth-actions/services/assignees";
import type {
  NotificationKind,
  Severity,
  SeverityFilter,
} from "@/types/schemas/monitoring";
import { IncidentRepository } from "../repositories/IncidentRepository";
import { MonitoringRepository } from "../repositories/MonitoringRepository";
import {
  NotificationRepository,
  type NotificationRow,
} from "../repositories/NotificationRepository";
import type { NotificationIntent } from "./IncidentService";

// In-app notifications (FR-060): one row per user, run and kind, linking the
// run's incidents. Recipients are the responsible members, subscribers and
// the incident's assignee, each filtered by their own severity setting.
// Email (FR-061, FR-062) goes to the same people through their email filter:
// one message per user per run, listing every incident it raised.
// Members who left the organization are dropped at read time, so modes
// without member rows never notify a departed person.

function passes(filter: SeverityFilter, severity: Severity) {
  return filter === "all" || (filter === "critical" && severity === "critical");
}

/** Members of the organization right now, by user id. */
async function currentMembers(organizationId: string) {
  const members = await listAssignableMembers({ organizationId });
  return new Map(members.map((m) => [m.userId, m]));
}

const KIND_PREFIX: Record<NotificationIntent["kind"], string> = {
  incident_new: "New",
  incident_escalated: "Escalated",
  incident_recovered: "Recovered",
};

/** Delivers a run's notification intents. Safe to repeat for the same run. */
export async function sendMonitoringNotifications(input: {
  projectId: string;
  runId: string;
  intents: NotificationIntent[];
}) {
  if (input.intents.length === 0) return { delivered: 0 };
  const { projectId, runId } = input;
  const organizationId =
    await MonitoringRepository.organizationIdForProject(projectId);
  const [incidents, base, members] = await Promise.all([
    IncidentRepository.getIncidentsByIds(
      projectId,
      input.intents.map((i) => i.incidentId),
    ),
    NotificationRepository.recipients(projectId),
    currentMembers(organizationId),
  ]);
  const assigneeOf = new Map(incidents.map((i) => [i.id, i.assigneeUserId]));
  const users = [
    ...new Set([
      ...base,
      ...incidents.flatMap((i) => (i.assigneeUserId ? [i.assigneeUserId] : [])),
    ]),
  ].filter((u) => members.has(u));
  const prefs = await NotificationRepository.preferences(organizationId, users);

  const now = new Date().toISOString();
  const rows = new Map<string, NotificationRow>();
  const links: { notificationId: string; incidentId: string }[] = [];
  const emailItems = new Map<string, NotificationIntent[]>();
  for (const intent of input.intents) {
    const audience = new Set(base);
    const assignee = assigneeOf.get(intent.incidentId);
    if (assignee) audience.add(assignee);
    for (const userId of audience) {
      if (!members.has(userId)) continue;
      if (passes(prefs.get(userId)?.email ?? "critical", intent.severity)) {
        emailItems.set(userId, [...(emailItems.get(userId) ?? []), intent]);
      }
      if (!passes(prefs.get(userId)?.inApp ?? "all", intent.severity)) continue;
      // Deterministic, so a retried notify step adds nothing.
      const id = `${runId}:${userId}:${intent.kind}`;
      rows.set(id, {
        id,
        organizationId,
        projectId,
        userId,
        kind: intent.kind,
        runId,
        groupKey: runId,
        createdAt: now,
      });
      links.push({ notificationId: id, incidentId: intent.incidentId });
    }
  }
  await NotificationRepository.insertNotifications([...rows.values()], links);
  await NotificationRepository.setNotifiedSeverity(
    projectId,
    input.intents
      .filter((i) => i.kind !== "incident_recovered")
      .map((i) => ({ id: i.incidentId, severity: i.severity })),
  );
  const emailed = await sendRunEmails({
    projectId,
    runId,
    items: emailItems,
    members,
    titles: new Map(incidents.map((i) => [i.id, i.title])),
  });
  return { delivered: rows.size, emailed };
}

async function sendRunEmails(input: {
  projectId: string;
  runId: string;
  items: Map<string, NotificationIntent[]>;
  members: Map<string, { email: string }>;
  titles: Map<string, string>;
}) {
  // A recovery alone is not worth an email.
  const users = [...input.items].filter(([, list]) =>
    list.some((i) => i.kind !== "incident_recovered"),
  );
  if (users.length === 0 || !isMonitoringEmailAvailable()) return 0;
  const [projectName, already] = await Promise.all([
    NotificationRepository.projectName(input.projectId),
    NotificationRepository.emailedUsers(input.runId),
  ]);
  let sent = 0;
  for (const [userId, list] of users) {
    const email = input.members.get(userId)?.email;
    if (!email || already.has(userId)) continue;
    const critical = list.filter(
      (i) => i.severity === "critical" && i.kind !== "incident_recovered",
    ).length;
    const opened = list.filter((i) => i.kind !== "incident_recovered").length;
    const summary = list
      .map(
        (i) =>
          `${KIND_PREFIX[i.kind]} (${i.severity}): ${input.titles.get(i.incidentId) ?? "Incident"}`,
      )
      .join("\n");
    try {
      const delivered = await sendMonitoringAlertEmail({
        email,
        subject: `${projectName}: ${critical ? `${critical} critical` : opened} SEO ${opened === 1 ? "alert" : "alerts"}`,
        projectName,
        summary,
        appPath: `/p/${input.projectId}/monitoring/alerts`,
        idempotencyKey: `run:${input.runId}:user:${userId}`,
      });
      if (!delivered) return sent;
      await NotificationRepository.markEmailed(
        input.runId,
        userId,
        new Date().toISOString(),
      );
      sent++;
    } catch (error) {
      // The in-app notification already landed; one failed email must not
      // fail the run or block the other recipients.
      console.error("monitoring.email_failed", { runId: input.runId, error });
    }
  }
  return sent;
}

/** Tells a newly assigned member, unless they assigned it to themselves. */
export async function sendAssignmentNotification(input: {
  organizationId: string;
  projectId: string;
  incidentId: string;
  severity: Severity;
  assigneeUserId: string;
  actorUserId: string;
  eventId: string;
}) {
  if (input.assigneeUserId === input.actorUserId) return;
  const prefs = await NotificationRepository.preferences(input.organizationId, [
    input.assigneeUserId,
  ]);
  if (!passes(prefs.get(input.assigneeUserId)?.inApp ?? "all", input.severity))
    return;
  await sendSystemNotification({
    organizationId: input.organizationId,
    projectId: input.projectId,
    userIds: [input.assigneeUserId],
    kind: "incident_assigned",
    groupKey: `assigned:${input.eventId}`,
    incidentId: input.incidentId,
  });
}

/** One notification per user outside a run (assignment, system notices). */
export async function sendSystemNotification(input: {
  organizationId: string;
  projectId: string;
  userIds: string[];
  kind: Extract<NotificationKind, "incident_assigned" | "system">;
  groupKey: string;
  incidentId?: string;
}) {
  const now = new Date().toISOString();
  const rows = input.userIds.map((userId) => ({
    id: `${input.groupKey}:${userId}:${input.kind}`,
    organizationId: input.organizationId,
    projectId: input.projectId,
    userId,
    kind: input.kind,
    runId: null,
    groupKey: input.groupKey,
    createdAt: now,
  }));
  const incidentId = input.incidentId;
  await NotificationRepository.insertNotifications(
    rows,
    incidentId ? rows.map((r) => ({ notificationId: r.id, incidentId })) : [],
  );
}
