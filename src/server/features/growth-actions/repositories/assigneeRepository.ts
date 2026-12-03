import { and, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { db } from "@/db";
import { growthActions, member, projects, user } from "@/db/schema";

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
  const rows = await db
    .selectDistinct({ userId: growthActions.assigneeUserId })
    .from(growthActions)
    .innerJoin(projects, eq(projects.id, growthActions.projectId))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        isNotNull(growthActions.assigneeUserId),
      ),
    );
  return rows.flatMap((row) => (row.userId ? [row.userId] : []));
}

/** Nulls the assignee of these people on actions in the organization's projects. */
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
    await db
      .update(growthActions)
      .set({ assigneeUserId: null, updatedAt: now })
      .where(
        and(
          inArray(
            growthActions.assigneeUserId,
            userIds.slice(i, i + CLEAR_CHUNK_SIZE),
          ),
          inArray(growthActions.projectId, organizationProjects),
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
