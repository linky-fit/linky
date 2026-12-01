import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import type { AtomRegistry } from "effect/reactivity";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
  onLogoutInAnotherTab,
} from "./logoutWipe.web";

export { isLogoutPending as isSignOutPending };

/** Finishes a sign-out an earlier page started; with none, reloads when another tab signs out. */
export const finishPendingSignOut = async (
  ports: PlatformPorts,
): Promise<"none" | "restart" | "secretsUnavailable"> => {
  if (!isLogoutPending()) {
    onLogoutInAnotherTab(ports.lifecycle.reload);
    return "none";
  }
  await finishPendingLogout();
  return "restart";
};

/**
 * Forgets the identity, which the wipe would erase too, and has every tab
 * reload into the wipe, since an open Evolu worker keeps the database files.
 */
export const wipeDeviceData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  await registry.get(platformAtom).secrets.clearIdentity();
  markLogoutPending();
};
