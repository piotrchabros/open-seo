import { env } from "cloudflare:workers";
import { listMembers } from "@every-app/sdk/server";
import { sortBy } from "remeda";
import { isEveryAppAuthMode, usesBetterAuth } from "@/lib/auth-mode";
import { AssigneeRepository } from "@/server/features/growth-actions/repositories/assigneeRepository";
import { AppError } from "@/server/lib/errors";
import { gatewayCallFor } from "@/server/lib/gateway-attribution";

type AssignableMember = { userId: string; name: string; email: string };

async function loadMembers(
  organizationId: string,
): Promise<AssignableMember[]> {
  if (usesBetterAuth(env.AUTH_MODE)) {
    return AssigneeRepository.listOrganizationMembers(organizationId);
  }
  if (isEveryAppAuthMode(env.AUTH_MODE)) {
    const { members } = await listMembers({ env, for: gatewayCallFor() });
    return members.map((m) => ({ userId: m.id, name: m.name, email: m.email }));
  }
  return AssigneeRepository.listUsersWithoutMembership();
}

// A failed load is never a reason to clear anyone, and an empty list is
// treated as a failed load.
async function clearDepartedAssignees(
  organizationId: string,
  memberIds: Set<string>,
): Promise<void> {
  if (memberIds.size === 0) return;
  const assigned = await AssigneeRepository.listAssignedUserIds(organizationId);
  const leavers = assigned.filter((id) => !memberIds.has(id));
  if (leavers.length === 0) return;
  await AssigneeRepository.clearAssignees(
    organizationId,
    leavers,
    new Date().toISOString(),
  );
}

/** Loading the list also clears people who left; a failed or empty one clears nobody. */
export async function listAssignableMembers(scope: {
  organizationId: string;
}): Promise<AssignableMember[]> {
  const members = await loadMembers(scope.organizationId);
  try {
    await clearDepartedAssignees(
      scope.organizationId,
      new Set(members.map((m) => m.userId)),
    );
  } catch (error) {
    console.error("growth-actions: clearing departed assignees failed", error);
  }
  return sortBy(members, (m) => m.name.toLowerCase());
}

/**
 * Throws VALIDATION_ERROR unless the person is a member of the organization.
 * Fails closed when the list cannot be loaded.
 */
export async function assertAssignable(
  organizationId: string,
  userId: string,
): Promise<void> {
  let members: AssignableMember[];
  try {
    members = await listAssignableMembers({ organizationId });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      "VALIDATION_ERROR",
      "Could not check who can be assigned. Try again.",
    );
  }
  if (!members.some((m) => m.userId === userId)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "That person is not a member of this organization.",
    );
  }
}
