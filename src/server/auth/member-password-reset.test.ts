import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemberPassword } from "./member-password-reset";
import { AuthRepository } from "@/server/auth/repositories/AuthRepository";
import { setUserPasswordAndSignOut } from "@/server/auth/set-user-password";

vi.mock("@/server/auth/repositories/AuthRepository", () => ({
  AuthRepository: {
    getMemberInOrganization: vi.fn(),
    listMembershipsForUser: vi.fn(),
  },
}));
vi.mock("@/server/auth/set-user-password", () => ({
  setUserPasswordAndSignOut: vi.fn(),
}));

const owner = { userId: "owner", organizationId: "org-a", role: "owner" };

function memberships(...organizationIds: string[]) {
  return organizationIds.map((organizationId) => ({
    organizationId,
    organizationName: organizationId,
    role: "admin",
  }));
}

beforeEach(() => {
  vi.mocked(AuthRepository.getMemberInOrganization).mockResolvedValue({
    userId: "teammate",
    role: "admin",
  });
  vi.mocked(AuthRepository.listMembershipsForUser).mockResolvedValue(
    memberships("org-a"),
  );
});

describe("resetMemberPassword", () => {
  it("sets a new random password on a member of this organization only", async () => {
    const password = await resetMemberPassword(owner, "member-1");

    expect(password).toHaveLength(24);
    expect(setUserPasswordAndSignOut).toHaveBeenCalledWith(
      "teammate",
      password,
    );
  });

  it("refuses an account that also belongs to another organization", async () => {
    vi.mocked(AuthRepository.listMembershipsForUser).mockResolvedValue(
      memberships("org-a", "org-b"),
    );

    await expect(resetMemberPassword(owner, "member-1")).rejects.toThrow(
      "another organization",
    );
    expect(setUserPasswordAndSignOut).not.toHaveBeenCalled();
  });
});
