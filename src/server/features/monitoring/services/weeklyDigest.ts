import { sendLoopsEvent } from "@/server/email/loops-client";
import { listAssignableMembers } from "@/server/features/growth-actions/services/assignees";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import { AgencyDashboardRepository } from "../repositories/AgencyDashboardRepository";
import { NotificationRepository } from "../repositories/NotificationRepository";

// The opt-in weekly digest (FR-063): on Mondays (UTC), one email per member
// per organization summarizing the last 7 days of its monitored projects.

const DAY_MS = 86_400_000;

/** ISO week, e.g. 2026-W50, so a repeated Monday run sends nothing new. */
function isoWeek(date: Date) {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

const of = (rows: { projectId: string; count: number }[], id: string) =>
  Number(rows.find((r) => r.projectId === id)?.count ?? 0);

async function organizationSummary(organizationId: string, since: string) {
  const [projects, opened, resolved, lost, gained, credits] = await Promise.all(
    [
      AgencyDashboardRepository.monitoredProjects(organizationId),
      AgencyDashboardRepository.incidentsSince(organizationId, "opened", since),
      AgencyDashboardRepository.incidentsSince(
        organizationId,
        "resolved",
        since,
      ),
      AgencyDashboardRepository.domainChangesSince(
        organizationId,
        "lost_domain",
        since,
      ),
      AgencyDashboardRepository.domainChangesSince(
        organizationId,
        "new_domain",
        since,
      ),
      AgencyDashboardRepository.creditsUsedSince(organizationId, since),
    ],
  );
  return projects.map((p) => ({
    name: p.name,
    opened: of(opened, p.id),
    resolved: of(resolved, p.id),
    domainsGained: of(gained, p.id),
    domainsLost: of(lost, p.id),
    credits: Number(credits.find((c) => c.projectId === p.id)?.total ?? 0),
  }));
}

export async function sendWeeklyMonitoringDigest(now = new Date()) {
  if (now.getUTCDay() !== 1) return;
  const apiKey = await getOptionalEnvValue("LOOPS_API_KEY");
  const baseUrl = await getOptionalEnvValue("BETTER_AUTH_URL");
  if (!apiKey || !baseUrl) return;

  const since = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const week = isoWeek(now);
  const byOrganization = new Map<string, string[]>();
  for (const s of await NotificationRepository.digestSubscribers()) {
    byOrganization.set(s.organizationId, [
      ...(byOrganization.get(s.organizationId) ?? []),
      s.userId,
    ]);
  }
  for (const [organizationId, userIds] of byOrganization) {
    try {
      const projects = await organizationSummary(organizationId, since);
      if (projects.length === 0) continue;
      // Members only: someone who left keeps a preference row but no access.
      const members = new Map(
        (await listAssignableMembers({ organizationId })).map((m) => [
          m.userId,
          m,
        ]),
      );
      const total = (pick: (p: (typeof projects)[number]) => number) =>
        projects.reduce((sum, p) => sum + pick(p), 0);
      const summary = projects
        .map(
          (p) =>
            `${p.name}: ${p.opened} new, ${p.resolved} resolved, +${p.domainsGained}/-${p.domainsLost} domains, ${p.credits} credits`,
        )
        .join("\n");
      for (const userId of userIds) {
        const member = members.get(userId);
        if (!member) continue;
        await sendLoopsEvent({
          apiKey,
          idempotencyKey: `digest:${week}:${organizationId}:${userId}`,
          payload: {
            email: member.email,
            userId,
            eventName: "monitoring_weekly_digest",
            eventProperties: {
              week,
              projects: projects.length,
              incidentsOpened: total((p) => p.opened),
              incidentsResolved: total((p) => p.resolved),
              creditsUsed: total((p) => p.credits),
              summary,
              dashboardUrl: new URL("/monitoring", baseUrl).href,
            },
          },
          logContext: { action: "monitoring-digest", organizationId },
        });
      }
    } catch (error) {
      // One organization must not stop the others.
      console.error("monitoring.digest_failed", { organizationId, error });
    }
  }
}
