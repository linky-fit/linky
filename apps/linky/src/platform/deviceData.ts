import { platformAtom } from "@linky-fit/linky-core/state/platform";
import type { AtomRegistry } from "effect/reactivity";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
  onLogoutInAnotherTab,
} from "./logoutWipe.web";

/**
 * Finishes a sign-out an earlier page started; true when the page must
 * reload. Otherwise calls `onSignOutElsewhere` when another tab signs out.
 */
export const finishPendingSignOut = async (
  onSignOutElsewhere: () => void,
): Promise<boolean> => {
  if (!isLogoutPending()) {
    onLogoutInAnotherTab(onSignOutElsewhere);
    return false;
  }
  await finishPendingLogout();
  return true;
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
