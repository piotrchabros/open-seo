import { sort } from "remeda";
import { beforeEach, expect, it, vi } from "vitest";
import { sendMonitoringAlertEmail } from "@/server/email/loops";
import { alertIncidents, projectResponsibleMembers } from "@/db/schema";
import { sendMonitoringNotifications } from "./monitoringNotifications";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));
vi.mock("@/server/email/loops", () => ({
  isMonitoringEmailAvailable: () => true,
  sendMonitoringAlertEmail: vi.fn(),
}));
vi.mock("@/server/features/growth-actions/services/assignees", () => ({
  listAssignableMembers: async () => [
    { userId: "ana", name: "Ana", email: "ana@example.com" },
    { userId: "ben", name: "Ben", email: "ben@example.com" },
  ],
}));

const T = "2026-12-01T03:00:00.000Z";
const incident = (id: string, severity: "critical" | "warning") => ({
  id,
  projectId: "project",
  ruleKind: "page_noindex" as const,
  area: "technical" as const,
  incidentKey: `page_noindex:page:${id}`,
  scopeType: "page" as const,
  scopeKey: id,
  status: "detected" as const,
  severity,
  title: `Title ${id}`,
  description: "",
  metric: "noindex",
  comparison: "absolute" as const,
  source: "direct_fetch" as const,
  suggestedFix: "",
  detectedAt: T,
  lastSeenAt: T,
  createdAt: T,
  updatedAt: T,
});

// Both members are responsible and keep the default email filter: critical.
beforeEach(async () => {
  vi.mocked(sendMonitoringAlertEmail).mockResolvedValue(true);
  await testDb.seedProject();
  await testDb.db.insert(projectResponsibleMembers).values([
    { projectId: "project", userId: "ana", position: 0 },
    { projectId: "project", userId: "ben", position: 1 },
  ]);
  await testDb.db
    .insert(alertIncidents)
    .values([
      incident("home", "critical"),
      incident("pricing", "critical"),
      incident("blog", "warning"),
    ]);
});

it("sends one email per member per run listing every incident", async () => {
  await sendMonitoringNotifications({
    projectId: "project",
    runId: "run",
    intents: [
      { kind: "incident_new", incidentId: "home", severity: "critical" },
      { kind: "incident_new", incidentId: "pricing", severity: "critical" },
    ],
  });
  const calls = vi.mocked(sendMonitoringAlertEmail).mock.calls.map(([a]) => a);
  expect(
    sort(
      calls.map((c) => c.email),
      (a, b) => a.localeCompare(b),
    ),
  ).toEqual(["ana@example.com", "ben@example.com"]);
  for (const call of calls) {
    expect(call.summary).toContain("Title home");
    expect(call.summary).toContain("Title pricing");
  }
});

it("emails no critical-only member about a warning", async () => {
  await sendMonitoringNotifications({
    projectId: "project",
    runId: "run",
    intents: [
      { kind: "incident_new", incidentId: "blog", severity: "warning" },
    ],
  });
  expect(sendMonitoringAlertEmail).not.toHaveBeenCalled();
});
