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
import { mirroringPushNsec } from "./pushNsecMirror.web";
import { deferPwaUpdateWhile } from "./pwaUpdate.web";
import { browserSecretStore, readBrowserSecret } from "./secrets.web";
import { restartApp } from "./restart";
import { makeWalletWork } from "./walletWork";

/** The browser's ports, over the storage the Vite build of this origin wrote. */
export const makePlatformPorts = (): PlatformPorts => {
  // This tab's wallet work holds back a restart and a service worker update; other tabs' work does not.
  const walletWork = makeWalletWork(restartApp, deferPwaUpdateWhile);
  const wallet: WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      makeLocalStorageKeyValueStore(
        browserLeaseLocks(),
        walletWork.acquireWalletWorkGuard,
      ),
    ),
    // Before the seed, so the runtime sees the copied counters. Removal gate in app/migrations/AGENTS.md.
    prepareStorage: migrateLegacyCashuLocalState,
  };
  return {
    kv: localStorageKv,
    secrets: {
      read: (key) => Promise.resolve(readBrowserSecret(key)),
      ...mirroringPushNsec(
        makeIdentitySecrets({
          store: browserSecretStore,
          kv: localStorageKv,
          wipeSeedBoundState: (mnemonic) =>
            wipeLinkshuSeedBoundState(wallet, mnemonic),
        }),
      ),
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
