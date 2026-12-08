import { beforeEach, expect, it, vi } from "vitest";
import {
  alertIncidents,
  monitoringNotifications,
  monitoringProfiles,
  organization,
  projects,
} from "@/db/schema";
import { DashboardService } from "./dashboards";
import { IncidentWorkService } from "./IncidentWorkService";
import { NotificationService } from "./NotificationService";

const { testDb } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return { testDb: await createTestDb() };
});
vi.mock("cloudflare:workers", () => ({ env: { DATABASE_PROVIDER: "d1" } }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({
  runBatch: testDb.runBatch,
  executeInBatches: async (
    items: unknown[],
    build: (tx: unknown, item: unknown) => Promise<unknown>,
  ) => {
    for (const item of items) await build(testDb.db, item);
  },
}));
vi.mock("@/server/features/growth-actions/services/assignees", () => ({
  listAssignableMembers: async ({
    organizationId,
  }: {
    organizationId: string;
  }) => [{ userId: `${organizationId}-user`, name: "", email: "" }],
  assertAssignable: async () => undefined,
}));

const T = "2026-12-01T03:00:00.000Z";
const A = { organizationId: "organization", userId: "organization-user" };
const B = { organizationId: "other", userId: "other-user" };
const inA = { ...A, projectId: "project" };
const inB = { ...B, projectId: "other-project" };

// Org A has one open incident and a notification; org B has its own project.
beforeEach(async () => {
  await testDb.seedProject();
  await testDb.db.insert(organization).values({
    id: "other",
    name: "Other",
    slug: "other",
    createdAt: new Date(0),
  });
  await testDb.db.insert(projects).values({
    id: "other-project",
    organizationId: "other",
    name: "Other",
    domain: "other.example",
  });
  await testDb.db.insert(alertIncidents).values({
    id: "incident",
    projectId: "project",
    ruleKind: "page_noindex",
    area: "technical",
    incidentKey: "page_noindex:page:home",
    scopeType: "page",
    scopeKey: "home",
    status: "detected",
    severity: "critical",
    title: "Priority page set to noindex",
    description: "Robots directive: noindex.",
    metric: "noindex",
    comparison: "absolute",
    source: "direct_fetch",
    suggestedFix: "Remove noindex.",
    detectedAt: T,
    lastSeenAt: T,
    createdAt: T,
    updatedAt: T,
  });
  await testDb.db.insert(monitoringNotifications).values({
    id: "n1",
    organizationId: "organization",
    projectId: "project",
    userId: A.userId,
    kind: "incident_new",
    groupKey: "run",
    createdAt: T,
  });
});

it("hides one organization's incidents and notifications from another", async () => {
  await expect(
    IncidentWorkService.getIncident(inB, "incident"),
  ).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  await expect(
    IncidentWorkService.updateIncident(inB, {
      incidentId: "incident",
      status: "acknowledged",
    }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    IncidentWorkService.createActionFromIncident(inB, "incident"),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect((await IncidentWorkService.listIncidents(B, {})).items).toEqual([]);
  expect(
    (await IncidentWorkService.listIncidents(B, { projectId: "project" }))
      .items,
  ).toEqual([]);
  expect(
    (await NotificationService.list({ ...B, userId: A.userId })).items,
  ).toEqual([]);
});

it("creates one Action per incident", async () => {
  const first = await IncidentWorkService.createActionFromIncident(
    inA,
    "incident",
  );
  const second = await IncidentWorkService.createActionFromIncident(
    inA,
    "incident",
  );
  expect(second).toEqual({ actionId: first.actionId, alreadyExists: true });
  const [incident] = await testDb.db.select().from(alertIncidents);
  expect(incident).toMatchObject({
    actionId: first.actionId,
    status: "in_progress",
  });
});

it("refuses an assignee from outside the organization", async () => {
  await expect(
    IncidentWorkService.updateIncident(inA, {
      incidentId: "incident",
      assigneeUserId: B.userId,
    }),
  ).rejects.toMatchObject({ code: "INVALID_ASSIGNEE" });
});

it("shows only the caller's organization on the agency dashboard", async () => {
  const profile = {
    enabled: true,
    preset: "small_business" as const,
    createdAt: T,
    updatedAt: T,
  };
  await testDb.db.insert(monitoringProfiles).values([
    { ...profile, projectId: "project" },
    { ...profile, projectId: "other-project" },
  ]);
  const { rows, recentlyResolved } = await DashboardService.getAgencyDashboard(
    B.organizationId,
    "critical",
  );
  expect(rows.map((r) => r.projectId)).toEqual(["other-project"]);
  expect(rows[0]?.criticalOpen).toBe(0);
  expect(recentlyResolved).toEqual([]);
});
