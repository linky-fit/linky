import { KeyValueStore } from "@linky-fit/linkshu";
import {
  makeIdentitySecrets,
  wipeLinkshuSeedBoundState,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type {
  PlatformPorts,
  WalletPort,
} from "@linky-fit/linky-core/platform/ports";
import { Layer } from "effect";
import { getPrimaryBrowserLanguage } from "./browserLanguage.web";
import { localStorageKv, withTabLockIfFree } from "./browserStorage.web";
import { appConfig } from "./config";
import {
  browserTelemetryFacts,
  requiresDeviceMotionPermission,
} from "./device.web";
import {
  browserLeaseLocks,
  makeLocalStorageKeyValueStore,
} from "./linkshuStore.web";
import { migrateLegacyCashuLocalState } from "./linkshuStorageMigration.web";
import {
  acquireWalletWorkGuard,
  acquireWalletWorkGuardUnlessReloading,
  deferPwaUpdateWhile,
} from "./pwaUpdate.web";
import { readBrowserSecretOrFailure } from "./secrets.web";
import { deviceSecretStore } from "./secretStore";
import { restartApp } from "./restart";
import { makeWalletWork } from "./walletWork";

/** The browser's ports, over the storage the Vite build of this origin wrote. */
export const makePlatformPorts = (): PlatformPorts => {
  // Wallet work holds back this tab's restart, a local data wipe in any tab and a service worker update.
  const walletWork = makeWalletWork(
    restartApp,
    deferPwaUpdateWhile,
    acquireWalletWorkGuardUnlessReloading,
    acquireWalletWorkGuard,
  );
  const wallet: WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      makeLocalStorageKeyValueStore(
        browserLeaseLocks(),
        walletWork.continueWalletWork,
      ),
    ),
    // Before the seed, so the runtime sees the copied counters. Removal gate in linky-core/src/react/migrations/AGENTS.md.
    prepareStorage: migrateLegacyCashuLocalState,
  };
  return {
    kv: localStorageKv,
    secrets: {
      read: (key) => Promise.resolve(readBrowserSecretOrFailure(key)),
      ...makeIdentitySecrets({
        store: deviceSecretStore,
        kv: localStorageKv,
        wipeSeedBoundState: (mnemonic) =>
          wipeLinkshuSeedBoundState(wallet, mnemonic),
      }),
    },
    config: appConfig,
    lifecycle: {
      ...walletWork,
      withTabLockIfFree,
      isOnline: () => navigator.onLine !== false,
    },
    device: {
      preferredLanguage: getPrimaryBrowserLanguage,
      requiresMotionPermission: requiresDeviceMotionPermission,
      telemetryFacts: () => browserTelemetryFacts(),
    },
    wallet,
  };
};
