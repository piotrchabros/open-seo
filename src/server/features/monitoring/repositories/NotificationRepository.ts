import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { chunk } from "remeda";
import { db } from "@/db";
import { runBatch } from "@/db/runBatch";
import {
  alertIncidents,
  monitoringNotificationIncidents,
  monitoringNotificationPreferences,
  monitoringNotifications,
  monitoringSubscriptions,
  projectResponsibleMembers,
  projects,
} from "@/db/schema";
import type { SeverityFilter } from "@/types/schemas/monitoring";

// Who hears about a project's incidents, their filters, and the in-app inbox.
// Reads are scoped by organization and user; project rows by projectId.

export type NotificationRow = typeof monitoringNotifications.$inferInsert;

/** D1 binds at most 100 parameters per statement. */
const IDS_PER_STATEMENT = 90;
const NOTIFICATIONS_PER_INSERT = 10;
const LINKS_PER_INSERT = 45;

async function recipients(projectId: string) {
  const [responsible, subscribed] = await Promise.all([
    db
      .select({ userId: projectResponsibleMembers.userId })
      .from(projectResponsibleMembers)
      .where(eq(projectResponsibleMembers.projectId, projectId))
      .orderBy(projectResponsibleMembers.position),
    db
      .select({ userId: monitoringSubscriptions.userId })
      .from(monitoringSubscriptions)
      .where(eq(monitoringSubscriptions.projectId, projectId)),
  ]);
  return [...new Set([...responsible, ...subscribed].map((r) => r.userId))];
}

async function preferences(organizationId: string, userIds: string[]) {
  const out = new Map<
    string,
    { inApp: SeverityFilter; email: SeverityFilter; weeklyDigest: boolean }
  >();
  for (const ids of chunk(userIds, IDS_PER_STATEMENT)) {
    const rows = await db
      .select()
      .from(monitoringNotificationPreferences)
      .where(
        and(
          eq(monitoringNotificationPreferences.organizationId, organizationId),
          inArray(monitoringNotificationPreferences.userId, ids),
        ),
      );
    for (const r of rows) out.set(r.userId, r);
  }
  return out;
}

/** Inserts notifications and their incident links; repeats are ignored. */
async function insertNotifications(
  rows: NotificationRow[],
  links: { notificationId: string; incidentId: string }[],
) {
  if (rows.length === 0) return;
  await runBatch((tx) => [
    ...chunk(rows, NOTIFICATIONS_PER_INSERT).map((part) =>
      tx.insert(monitoringNotifications).values(part).onConflictDoNothing(),
    ),
    ...chunk(links, LINKS_PER_INSERT).map((part) =>
      tx
        .insert(monitoringNotificationIncidents)
        .values(part)
        .onConflictDoNothing(),
    ),
  ]);
}

/** The caller's notifications in one organization, newest first. */
async function listForUser(input: {
  organizationId: string;
  userId: string;
  cursor?: string;
  limit: number;
}) {
  const [cursorAt, cursorId] = input.cursor?.split("|") ?? [];
  const rows = await db
    .select({
      notification: monitoringNotifications,
      projectName: projects.name,
    })
    .from(monitoringNotifications)
    .innerJoin(projects, eq(projects.id, monitoringNotifications.projectId))
    .where(
      and(
        eq(monitoringNotifications.organizationId, input.organizationId),
        eq(monitoringNotifications.userId, input.userId),
        eq(projects.organizationId, input.organizationId),
        cursorAt && cursorId
          ? or(
              lt(monitoringNotifications.createdAt, cursorAt),
              and(
                eq(monitoringNotifications.createdAt, cursorAt),
                lt(monitoringNotifications.id, cursorId),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(
      desc(monitoringNotifications.createdAt),
      desc(monitoringNotifications.id),
    )
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const ids = page.map((r) => r.notification.id);
  const incidents: {
    notificationId: string;
    id: string;
    title: string;
    severity: "critical" | "warning";
    status: string;
    projectId: string;
  }[] = [];
  for (const part of chunk(ids, IDS_PER_STATEMENT)) {
    incidents.push(
      ...(await db
        .select({
          notificationId: monitoringNotificationIncidents.notificationId,
          id: alertIncidents.id,
          title: alertIncidents.title,
          severity: alertIncidents.severity,
          status: alertIncidents.status,
          projectId: alertIncidents.projectId,
        })
        .from(monitoringNotificationIncidents)
        .innerJoin(
          alertIncidents,
          eq(alertIncidents.id, monitoringNotificationIncidents.incidentId),
        )
        .where(inArray(monitoringNotificationIncidents.notificationId, part))),
    );
  }
  const last = page.at(-1)?.notification;
  return {
    items: page.map((r) => ({
      ...r.notification,
      projectName: r.projectName,
      incidents: incidents.filter(
        (i) => i.notificationId === r.notification.id,
      ),
    })),
    nextCursor:
      rows.length > input.limit && last ? `${last.createdAt}|${last.id}` : null,
  };
}

async function unreadCount(organizationId: string, userId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(monitoringNotifications)
    .where(
      and(
        eq(monitoringNotifications.organizationId, organizationId),
        eq(monitoringNotifications.userId, userId),
        isNull(monitoringNotifications.readAt),
      ),
    );
  return Number(row?.count ?? 0);
}

async function markRead(input: {
  organizationId: string;
  userId: string;
  ids: string[] | "all";
  at: string;
}) {
  const scope = and(
    eq(monitoringNotifications.organizationId, input.organizationId),
    eq(monitoringNotifications.userId, input.userId),
    isNull(monitoringNotifications.readAt),
  );
  if (input.ids === "all") {
    await db
      .update(monitoringNotifications)
      .set({ readAt: input.at })
      .where(scope);
    return;
  }
  for (const ids of chunk(input.ids, IDS_PER_STATEMENT)) {
    await db
      .update(monitoringNotifications)
      .set({ readAt: input.at })
      .where(and(scope, inArray(monitoringNotifications.id, ids)));
  }
}

async function getPreferences(organizationId: string, userId: string) {
  const [prefs, subscriptions] = await Promise.all([
    preferences(organizationId, [userId]),
    db
      .select({ projectId: monitoringSubscriptions.projectId })
      .from(monitoringSubscriptions)
      .innerJoin(projects, eq(projects.id, monitoringSubscriptions.projectId))
      .where(
        and(
          eq(monitoringSubscriptions.userId, userId),
          eq(projects.organizationId, organizationId),
        ),
      ),
  ]);
  return {
    inApp: prefs.get(userId)?.inApp ?? ("all" as const),
    email: prefs.get(userId)?.email ?? ("critical" as const),
    weeklyDigest: prefs.get(userId)?.weeklyDigest ?? false,
    subscribedProjectIds: subscriptions.map((s) => s.projectId),
  };
}

/** Saves filters and replaces the user's subscriptions in this organization. */
async function savePreferences(input: {
  organizationId: string;
  userId: string;
  inApp: SeverityFilter;
  email: SeverityFilter;
  weeklyDigest: boolean;
  /** Already checked to belong to the organization. */
  subscribedProjectIds: string[];
  orgProjectIds: string[];
}) {
  const { organizationId, userId } = input;
  await runBatch((tx) => [
    tx
      .insert(monitoringNotificationPreferences)
      .values({
        organizationId,
        userId,
        inApp: input.inApp,
        email: input.email,
        weeklyDigest: input.weeklyDigest,
      })
      .onConflictDoUpdate({
        target: [
          monitoringNotificationPreferences.organizationId,
          monitoringNotificationPreferences.userId,
        ],
        set: {
          inApp: input.inApp,
          email: input.email,
          weeklyDigest: input.weeklyDigest,
        },
      }),
    ...chunk(input.orgProjectIds, IDS_PER_STATEMENT).map((ids) =>
      tx
        .delete(monitoringSubscriptions)
        .where(
          and(
            eq(monitoringSubscriptions.userId, userId),
            inArray(monitoringSubscriptions.projectId, ids),
          ),
        ),
    ),
    ...chunk(input.subscribedProjectIds, LINKS_PER_INSERT).map((ids) =>
      tx
        .insert(monitoringSubscriptions)
        .values(ids.map((projectId) => ({ projectId, userId })))
        .onConflictDoNothing(),
    ),
  ]);
}

async function organizationProjectIds(organizationId: string) {
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.organizationId, organizationId));
  return rows.map((r) => r.id);
}

async function setNotifiedSeverity(
  projectId: string,
  updates: { id: string; severity: "critical" | "warning" }[],
) {
  if (updates.length === 0) return;
  await runBatch((tx) =>
    updates.map((u) =>
      tx
        .update(alertIncidents)
        .set({ notifiedSeverity: u.severity })
        .where(
          and(
            eq(alertIncidents.id, u.id),
            eq(alertIncidents.projectId, projectId),
          ),
        ),
    ),
  );
}

async function projectName(projectId: string) {
  const [row] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId));
  return row?.name ?? "";
}

/** Users already emailed for a run, so a retried notify step skips them. */
async function emailedUsers(runId: string) {
  const rows = await db
    .selectDistinct({ userId: monitoringNotifications.userId })
    .from(monitoringNotifications)
    .where(
      and(
        eq(monitoringNotifications.runId, runId),
        sql`${monitoringNotifications.emailedAt} is not null`,
      ),
    );
  return new Set(rows.map((r) => r.userId));
}

async function markEmailed(runId: string, userId: string, at: string) {
  await db
    .update(monitoringNotifications)
    .set({ emailedAt: at })
    .where(
      and(
        eq(monitoringNotifications.runId, runId),
        eq(monitoringNotifications.userId, userId),
      ),
    );
}

/** Every member, in every organization, who asked for the weekly digest. */
async function digestSubscribers() {
  return db
    .select({
      organizationId: monitoringNotificationPreferences.organizationId,
      userId: monitoringNotificationPreferences.userId,
    })
    .from(monitoringNotificationPreferences)
    .where(eq(monitoringNotificationPreferences.weeklyDigest, true));
}

export const NotificationRepository = {
  digestSubscribers,
  projectName,
  emailedUsers,
  markEmailed,
  recipients,
  preferences,
  insertNotifications,
  listForUser,
  unreadCount,
  markRead,
  getPreferences,
  savePreferences,
  organizationProjectIds,
  setNotifiedSeverity,
};
