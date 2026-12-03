import { and, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { db } from "@/db";
import {
  contentPlanItems,
  growthActions,
  member,
  projects,
  user,
} from "@/db/schema";

// D1 allows 100 bound parameters per statement: the chunk plus the organization id.
const CLEAR_CHUNK_SIZE = 90;

async function listOrganizationMembers(organizationId: string) {
  return db
    .select({ userId: user.id, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, organizationId));
}

/** Self-hosted modes keep users but no memberships: everyone is assignable. */
async function listUsersWithoutMembership() {
  return db
    .select({ userId: user.id, name: user.name, email: user.email })
    .from(user)
    .where(
      notExists(db.select().from(member).where(eq(member.userId, user.id))),
    );
}

async function listAssignedUserIds(organizationId: string): Promise<string[]> {
  const actionRows = await db
    .selectDistinct({ userId: growthActions.assigneeUserId })
    .from(growthActions)
    .innerJoin(projects, eq(projects.id, growthActions.projectId))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        isNotNull(growthActions.assigneeUserId),
      ),
    );
  const authorRows = await db
    .selectDistinct({ userId: contentPlanItems.authorUserId })
    .from(contentPlanItems)
    .innerJoin(projects, eq(projects.id, contentPlanItems.projectId))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        isNotNull(contentPlanItems.authorUserId),
      ),
    );
  const ids = new Set<string>();
  for (const { userId } of [...actionRows, ...authorRows]) {
    if (userId) ids.add(userId);
  }
  return [...ids];
}

/** Nulls these people on actions and plan items in the organization's projects. */
async function clearAssignees(
  organizationId: string,
  userIds: string[],
  now: string,
): Promise<void> {
  const organizationProjects = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.organizationId, organizationId));
  for (let i = 0; i < userIds.length; i += CLEAR_CHUNK_SIZE) {
    const chunk = userIds.slice(i, i + CLEAR_CHUNK_SIZE);
    await db
      .update(growthActions)
      .set({ assigneeUserId: null, updatedAt: now })
      .where(
        and(
          inArray(growthActions.assigneeUserId, chunk),
          inArray(growthActions.projectId, organizationProjects),
        ),
      );
    await db
      .update(contentPlanItems)
      .set({ authorUserId: null, updatedAt: now })
      .where(
        and(
          inArray(contentPlanItems.authorUserId, chunk),
          inArray(contentPlanItems.projectId, organizationProjects),
        ),
      );
  }
}

export const AssigneeRepository = {
  listOrganizationMembers,
  listUsersWithoutMembership,
  listAssignedUserIds,
  clearAssignees,
};
