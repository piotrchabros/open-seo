import type { EnsuredUserContext } from "@/middleware/ensure-user/types";
import { requireOrgPermission } from "@/server/auth/org-gate";
import { AuthRepository } from "@/server/auth/repositories/AuthRepository";
import { setUserPasswordAndSignOut } from "@/server/auth/set-user-password";
import { AppError } from "@/server/lib/errors";

// 18 random bytes as base64url: 24 characters, 144 bits.
function generatePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
}

// Owner-only, self-hosted password mode only (the caller checks the mode).
// Gives another member a new random password, signs them out everywhere, and
// returns the password once so the owner can pass it on.
//
// The account must belong to this organization alone: an owner here must not
// be able to take over an account that also has access to another
// organization. Those accounts are reset with the operator command instead.
export async function resetMemberPassword(
  context: Pick<EnsuredUserContext, "userId" | "organizationId" | "role">,
  memberId: string,
) {
  requireOrgPermission(context, { billing: ["manage"] });

  const target = await AuthRepository.getMemberInOrganization(
    memberId,
    context.organizationId,
  );
  if (!target) throw new AppError("NOT_FOUND");
  if (target.userId === context.userId) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Change your own password from the sign-in page instead.",
    );
  }

  const memberships = await AuthRepository.listMembershipsForUser(
    target.userId,
  );
  if (
    memberships.some(
      (membership) => membership.organizationId !== context.organizationId,
    )
  ) {
    throw new AppError(
      "CONFLICT",
      "This account also belongs to another organization.",
    );
  }

  const password = generatePassword();
  await setUserPasswordAndSignOut(target.userId, password);
  return password;
}
