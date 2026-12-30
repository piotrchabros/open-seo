import { getAuth } from "@/lib/auth";

// Sets a user's email-and-password credential, creating it when they have
// none yet (an account that only ever signed in another way), and signs them
// out everywhere so the old password stops working at once.
export async function setUserPasswordAndSignOut(
  userId: string,
  plaintextPassword: string,
) {
  const context = await getAuth().$context;
  const password = await context.password.hash(plaintextPassword);
  const accounts = await context.internalAdapter.findAccounts(userId);
  if (accounts.some((account) => account.providerId === "credential")) {
    await context.internalAdapter.updatePassword(userId, password);
  } else {
    await context.internalAdapter.createAccount({
      userId,
      providerId: "credential",
      accountId: userId,
      password,
    });
  }
  await context.internalAdapter.deleteUserSessions(userId);
}
