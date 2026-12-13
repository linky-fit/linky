import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import type { AtomRegistry } from "effect/reactivity";
import { holdWalletWorkForSignOut } from "./bootGuard";
import {
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
  onLogoutInAnotherTab,
} from "./logoutWipe.web";
import { mirrorPushNsecBestEffort } from "./pushNsecMirror";
import { clearStoredPushNsec } from "./pushNsecStorage.web";
import {
  SIGN_OUT_WALLET_WORK_WAIT_MS,
  walletWorkSettlesWithin,
} from "./walletWork";

export { isLogoutPending as isSignOutPending };

export const finishPendingSignOut = async (
  ports: PlatformPorts,
): Promise<"none" | "restart" | "secretsUnavailable"> => {
  if (!isLogoutPending()) {
    onLogoutInAnotherTab(
      () =>
        void walletWorkSettlesWithin(
          ports.lifecycle,
          SIGN_OUT_WALLET_WORK_WAIT_MS,
        ).then(ports.lifecycle.reload),
    );
    return "none";
  }
  await holdWalletWorkForSignOut(finishPendingLogout);
  return "restart";
};

export const wipeDeviceData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  await clearStoredPushNsec();
  if (markLogoutPending()) return;
  const nsec = sessionSecrets(registry.get(sessionAtom))?.nsec;
  if (nsec) await mirrorPushNsecBestEffort(nsec);
  throw new Error(
    "The browser's storage refused the logout. It did not begin.",
  );
};
