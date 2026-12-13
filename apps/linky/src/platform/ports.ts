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
import { requiresDeviceMotionPermission } from "./device.web";
import {
  browserLeaseLocks,
  makeLocalStorageKeyValueStore,
} from "./linkshuStore.web";
import { migrateLegacyCashuLocalState } from "./linkshuStorageMigration.web";
import {
  acquireWalletWorkGuardUnlessReloading,
  deferPwaUpdateWhile,
} from "./pwaUpdate.web";
import { restartApp } from "./restart";
import { readBrowserSecretOrFailure } from "./secrets.web";
import { deviceSecretStore } from "./secretStore";
import { makeWalletWork } from "./walletWork";

export const makePlatformPorts = (): PlatformPorts => {
  const walletWork = makeWalletWork(
    restartApp,
    deferPwaUpdateWhile,
    acquireWalletWorkGuardUnlessReloading,
  );
  const wallet: WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      makeLocalStorageKeyValueStore(
        browserLeaseLocks(),
        walletWork.acquireWalletWorkGuard,
      ),
    ),
    prepareStorage: migrateLegacyCashuLocalState,
  };
  return {
    kv: localStorageKv,
    secrets: {
      read: (key) => Promise.resolve(readBrowserSecretOrFailure(key)),
      ...makeIdentitySecrets({
        store: deviceSecretStore,
        kv: localStorageKv,
        wipeSeedBoundState: (m) => wipeLinkshuSeedBoundState(wallet, m),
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
    },
    wallet,
  };
};
