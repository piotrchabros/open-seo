import { beforeEach, expect, it, vi } from "vitest";
import {
  contentPlanItems,
  contentTopics,
  growthActions,
  member,
  organization,
  projects,
  user,
} from "@/db/schema";
import { GrowthActionService } from "./GrowthActionService";

const { testDb, env, listMembers } = await vi.hoisted(async () => {
  const { createTestDb } = await import("@/db/testDb");
  return {
    testDb: await createTestDb(),
    env: { DATABASE_PROVIDER: "d1", AUTH_MODE: "everyapp" },
    listMembers: vi.fn(),
  };
});
vi.mock("cloudflare:workers", () => ({ env }));
vi.mock("@every-app/sdk/server", () => ({ listMembers }));
vi.mock("@/db", () => ({ db: testDb.db }));
vi.mock("@/db/runBatch", () => ({ runBatch: testDb.runBatch }));

const assign = (assigneeUserId: string | null) =>
  GrowthActionService.updateAction({
    projectId: "project",
    organizationId: "organization",
    actionIds: ["new"],
    patch: { assigneeUserId },
  });

const assignees = async () =>
  Object.fromEntries(
    (await testDb.db.select().from(growthActions)).map((row) => [
      row.id,
      row.assigneeUserId,
    ]),
  );

const action = (
  id: string,
  projectId: string,
  assigneeUserId: string | null,
): typeof growthActions.$inferInsert => ({
  id,
  projectId,
  assigneeUserId,
  dedupeKey: id,
  type: "other",
  origin: "user",
  status: "open",
  title: id,
  theme: "theme",
  reason: "",
  steps: "",
  opportunity: "medium",
  effort: "small",
  lastEventId: `${id}-event`,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});

const UNCHANGED = { new: null, old: "leaver", foreign: "leaver" };

beforeEach(async () => {
  env.AUTH_MODE = "everyapp";
  await testDb.seedProject();
  await testDb.db.insert(organization).values({
    id: "elsewhere",
    name: "Elsewhere",
    slug: "elsewhere",
    createdAt: new Date(0),
  });
  await testDb.db.insert(projects).values({
    id: "foreign",
    organizationId: "elsewhere",
    name: "Foreign",
    domain: "foreign.example",
  });
  await testDb.db
    .insert(growthActions)
    .values([
      action("new", "project", null),
      action("old", "project", "leaver"),
      action("foreign", "foreign", "leaver"),
    ]);
});

it("refuses a user of another organization as assignee", async () => {
  env.AUTH_MODE = "hosted";
  await testDb.db.delete(user);
  for (const [userId, organizationId] of [
    ["colleague", "organization"],
    ["stranger", "elsewhere"],
  ]) {
    await testDb.db
      .insert(user)
      .values({ id: userId, name: userId, email: `${userId}@example.com` });
    await testDb.db.insert(member).values({
      id: userId,
      userId,
      organizationId,
      role: "member",
      createdAt: new Date(0),
    });
  }

  await expect(assign("stranger")).rejects.toMatchObject({
    code: "VALIDATION_ERROR",
  });
  await expect(
    GrowthActionService.createAction({
      projectId: "project",
      organizationId: "organization",
      actor: { kind: "user", userId: "colleague", label: null },
      type: "other",
      title: "New",
      opportunity: "high",
      effort: "small",
      assigneeUserId: "stranger",
    }),
  ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  expect(Object.keys(await assignees())).toHaveLength(3);

  await assign("colleague");
  expect(await assignees()).toMatchObject({ new: "colleague" });
});

it("clears people who left once the member list loads, in this organization only", async () => {
  listMembers.mockResolvedValue({
    members: [{ id: "colleague", name: "C", email: "c@example.com" }],
  });
  const now = "2026-01-01T00:00:00Z";
  await testDb.db.insert(contentTopics).values({
    id: "topic",
    projectId: "project",
    name: "Topic",
    origin: "user",
    recommendation: "new_page",
    reasonKey: "not_scored",
    score: 1,
    createdAt: now,
    updatedAt: now,
  });
  await testDb.db.insert(contentPlanItems).values({
    id: "plan-item",
    projectId: "project",
    topicId: "topic",
    authorUserId: "leaver",
    dueDate: "2026-02-01",
    placedBy: "user",
    createdAt: now,
    updatedAt: now,
  });

  await assign("colleague");

  const [item] = await testDb.db.select().from(contentPlanItems);
  expect(item.authorUserId).toBeNull();

  expect(await assignees()).toEqual({
    new: "colleague",
    old: null,
    foreign: "leaver",
  });
});

it.each([
  ["fails", () => listMembers.mockRejectedValue(new Error("gateway down"))],
  ["is empty", () => listMembers.mockResolvedValue({ members: [] })],
])("assigns and clears nobody when the member list %s", async (_, arrange) => {
  arrange();

  await expect(assign("colleague")).rejects.toMatchObject({
    code: "VALIDATION_ERROR",
  });
  expect(await assignees()).toEqual(UNCHANGED);
});

it("without memberships, assigns users with no member row and refuses the rest", async () => {
  env.AUTH_MODE = "cloudflare_access";
  await testDb.db.delete(user);
  for (const userId of ["admin", "colleague"]) {
    await testDb.db
      .insert(user)
      .values({ id: userId, name: userId, email: `${userId}@example.com` });
  }
  await testDb.db.insert(member).values({
    id: "colleague",
    userId: "colleague",
    organizationId: "elsewhere",
    role: "member",
    createdAt: new Date(0),
  });

  await expect(assign("colleague")).rejects.toMatchObject({
    code: "VALIDATION_ERROR",
  });
  await assign("admin");
  expect(await assignees()).toMatchObject({ new: "admin" });
  await assign(null);
  expect(await assignees()).toMatchObject({ new: null });
});
