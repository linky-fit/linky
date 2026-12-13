import { KeyValueStore } from "@linky-fit/linkshu";
import {
  makeIdentitySecrets,
  type PlatformPorts,
  type WalletPort,
  wipeLinkshuSeedBoundState,
} from "@linky-fit/linky-core/platform";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session";
import { Layer } from "effect";
import type { AtomRegistry } from "effect/reactivity";
import { holdWalletWorkForSignOut } from "./bootGuard";
import {
  acquireWalletWorkGuardUnlessReloading,
  deferPwaUpdateWhile,
  finishPendingLogout,
  isLogoutPending,
  markLogoutPending,
  onLogoutInAnotherTab,
} from "./browserBoot.web";
import * as Brows from "./browserStorage.web";
import { appConfig } from "./config";
import { restartApp } from "./device";
import {
  makeWalletWork,
  SIGN_OUT_WALLET_WORK_WAIT_MS,
  walletWorkSettlesWithin,
} from "./platformShared";
import { deviceSecretStore, mirrorPushNsecBestEffort } from "./storage";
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
  await Brows.clearStoredPushNsec();
  if (markLogoutPending()) return;
  const nsec = sessionSecrets(registry.get(sessionAtom))?.nsec;
  if (nsec) await mirrorPushNsecBestEffort(nsec);
  throw new Error(
    "The browser's storage refused the logout. It did not begin.",
  );
};
export const makePlatformPorts = (): PlatformPorts => {
  const walletWork = makeWalletWork(
    restartApp,
    deferPwaUpdateWhile,
    acquireWalletWorkGuardUnlessReloading,
  );
  const wallet: WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      Brows.makeLocalStorageKeyValueStore(
        Brows.browserLeaseLocks(),
        walletWork.acquireWalletWorkGuard,
      ),
    ),
    prepareStorage: Brows.migrateLegacyCashuLocalState,
  };
  return {
    kv: Brows.localStorageKv,
    secrets: {
      read: (key) => Promise.resolve(Brows.readBrowserSecretOrFailure(key)),
      ...makeIdentitySecrets({
        store: deviceSecretStore,
        kv: Brows.localStorageKv,
        wipeSeedBoundState: (m) => wipeLinkshuSeedBoundState(wallet, m),
      }),
    },
    config: appConfig,
    lifecycle: {
      ...walletWork,
      withTabLockIfFree: Brows.withTabLockIfFree,
      isOnline: () => navigator.onLine !== false,
    },
    device: {
      preferredLanguage: Brows.getPrimaryBrowserLanguage,
      requiresMotionPermission: Brows.requiresDeviceMotionPermission,
    },
    wallet,
  };
};
