import type { AtomRegistry } from "effect/reactivity";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
} from "./logoutWipe.web";

/** Finishes a sign-out an earlier page started; true when the page must reload. */
export const finishPendingSignOut = async (): Promise<boolean> => {
  if (!isLogoutPending()) return false;
  await finishPendingLogout();
  return true;
};

/** Every tab reloads into the wipe, since an open Evolu worker keeps the database files. */
export const wipeDeviceData: (
  registry: AtomRegistry.AtomRegistry,
) => void = () => markLogoutPending();
