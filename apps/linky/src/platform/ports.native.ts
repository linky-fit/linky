import { KeyValueStore } from "@linky-fit/linkshu";
import {
  makeIdentitySecrets,
  wipeLinkshuSeedBoundState,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type {
  PlatformPorts,
  WalletPort,
} from "@linky-fit/linky-core/platform/ports";
import { makeStorageKeyValueStore } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Layer } from "effect";
import { getLocales } from "expo-localization";
import * as Network from "expo-network";
import { appConfig } from "./config";
import { deviceKv, deviceStorage } from "./deviceStorage.native";
import { makeNativeSecrets } from "./nativeSecrets";
import { restartApp } from "./restart";
import { deviceSecureStore } from "./secureStore.native";
import { makeTabLock, makeWalletWork } from "./walletWork";

const watchConnection = (): (() => boolean) => {
  let connected: boolean | undefined;
  const update = (s: Network.NetworkState) => {
    connected = s.isConnected;
  };
  Network.addNetworkStateListener(update);
  void Network.getNetworkStateAsync().then(update, () => {});
  return () => connected !== false;
};

export const makePlatformPorts = (): PlatformPorts => {
  const walletWork = makeWalletWork(restartApp);
  const wallet: WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      makeStorageKeyValueStore({
        storage: deviceStorage,
        acquireGuard: walletWork.acquireWalletWorkGuard,
      }),
    ),
  };
  const secrets = makeNativeSecrets(deviceSecureStore);
  return {
    kv: deviceKv,
    secrets: {
      read: secrets.read,
      ...makeIdentitySecrets({
        store: secrets.store,
        kv: deviceKv,
        wipeSeedBoundState: (m) => wipeLinkshuSeedBoundState(wallet, m),
      }),
    },
    config: appConfig,
    lifecycle: {
      ...walletWork,
      withTabLockIfFree: makeTabLock(),
      isOnline: watchConnection(),
    },
    device: {
      preferredLanguage: () =>
        (getLocales()[0]?.languageTag ?? "").trim().toLowerCase(),
      requiresMotionPermission: () => false,
    },
    wallet,
  };
};
