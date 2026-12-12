import { UserRoles } from "./auth/providers.server";
import type { SafeUser } from "./auth/safe-user";

interface PermissionOptions {
  requireVerified?: boolean;
  adminOnly?: boolean;
}

export function hasPermission(
  user: Pick<SafeUser, "roleId" | "signupVerifiedAt">,
  options: PermissionOptions = { requireVerified: true }
): boolean {
  if (user.roleId === UserRoles.ADMIN) {
    return true;
  }

  if (options.adminOnly) {
    return false;
  }

  if (options.requireVerified && !user.signupVerifiedAt) {
    return false;
  }

  return true;
}
