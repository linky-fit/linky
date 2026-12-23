import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { LocalizedError } from "@linky-fit/linky-core/utils/localizedError";
import type { AtomRegistry } from "effect/reactivity";
import { holdWalletWorkForSignOut } from "./bootGuard";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
  onLogoutInAnotherTab,
} from "./logoutWipe.web";
import { mirrorPushNsecBestEffort } from "./pushNsecMirror.web";
import { clearStoredPushNsec } from "./pushNsecStorage.web";
import {
  SIGN_OUT_WALLET_WORK_WAIT_MS,
  walletWorkSettlesWithin,
} from "./walletWork";

export { isLogoutPending as isSignOutPending };

/**
 * Finishes a sign-out an earlier page started, once no tab runs wallet work;
 * with none, reloads when another tab signs out, once this tab's wallet work
 * finished with every lease it takes, or after 30 s, when the reload still
 * waits for what runs but refuses new leases. A wipe that fails or is cut
 * short leaves the sign-out pending for the next start.
 */
export const finishPendingSignOut = async (
  ports: PlatformPorts,
): Promise<"none" | "restart" | "secretsUnavailable"> => {
  if (!isLogoutPending()) {
    const { lifecycle } = ports;
    onLogoutInAnotherTab(() => {
      void walletWorkSettlesWithin(
        lifecycle,
        SIGN_OUT_WALLET_WORK_WAIT_MS,
      ).then(lifecycle.reload);
    });
    return "none";
  }
  await holdWalletWorkForSignOut(finishPendingLogout);
  return "restart";
};

/**
 * Marks the sign-out pending, which has every tab reload into the wipe once
 * its own wallet work settled; the wipe erases the identity with everything
 * else. The service worker's nsec copy goes first, its only removal in a
 * sign-out: when it cannot, nothing changes and the sign-out rejects. The
 * marker goes last because other tabs act on it at once; when the storage
 * does not keep it, the copy is put back and the sign-out rejects.
 */
export const wipeDeviceData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  await clearStoredPushNsec();
  if (markLogoutPending()) return;
  const nsec = sessionSecrets(registry.get(sessionAtom))?.nsec;
  if (nsec) await mirrorPushNsecBestEffort(nsec);
  throw new LocalizedError("logoutStorageRefused");
};
