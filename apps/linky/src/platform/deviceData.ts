import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import type { AtomRegistry } from "effect/reactivity";
import { holdWalletWorkForSignOut } from "./bootGuard";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
  onLogoutInAnotherTab,
} from "./logoutWipe.web";
import { clearStoredPushNsec } from "./pushNsecStorage.web";

export { isLogoutPending as isSignOutPending };

/**
 * Finishes a sign-out an earlier page started, once no tab runs wallet work;
 * with none, reloads when another tab signs out. A wipe that fails or is cut
 * short leaves the sign-out pending for the next start.
 */
export const finishPendingSignOut = async (
  ports: PlatformPorts,
): Promise<"none" | "restart" | "secretsUnavailable"> => {
  if (!isLogoutPending()) {
    onLogoutInAnotherTab(ports.lifecycle.reload);
    return "none";
  }
  await holdWalletWorkForSignOut(finishPendingLogout);
  return "restart";
};

/**
 * Marks the sign-out pending, which has every tab reload into the wipe once
 * its own wallet work settled; the wipe erases the identity with everything
 * else. The service worker's nsec copy goes first, its only removal in a
 * sign-out: when it cannot, nothing changes and the sign-out rejects.
 */
export const wipeDeviceData: (
  registry: AtomRegistry.AtomRegistry,
) => Promise<void> = async () => {
  await clearStoredPushNsec();
  markLogoutPending();
};
