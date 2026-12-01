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
import { Platform } from "react-native";
import { restartForgettingLinks } from "../links/forgetInboundLinks";
import { appConfig } from "./config";
import { deviceKv, deviceStorage } from "./deviceStorage.native";
import { makeNativeSecrets } from "./nativeSecrets";
import { deviceSecureStore } from "./secureStore.native";
import { restartApp } from "./restart";
import { makeTabLock, makeWalletWork } from "./walletWork";

const watchConnection = (): (() => boolean) => {
  let connected: boolean | undefined;
  const update = (state: Network.NetworkState) => {
    connected = state.isConnected;
  };
  Network.addNetworkStateListener(update);
  void Network.getNetworkStateAsync().then(update, () => {});
  return () => connected !== false;
};

/** The phone's ports: SQLite key-value storage, the secure store, and one JS context. */
export const makePlatformPorts = (): PlatformPorts => {
  const walletWork = makeWalletWork(restartForgettingLinks(restartApp));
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
        wipeSeedBoundState: (mnemonic) =>
          wipeLinkshuSeedBoundState(wallet, mnemonic),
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
      // Accelerometer and gyroscope need no permission on either platform.
      requiresMotionPermission: () => false,
      telemetryFacts: () => ({
        appHost: null,
        devicePlatform:
          Platform.OS === "android"
            ? "android"
            : Platform.OS === "ios" && Platform.isPad
              ? "ipad"
              : "iphone",
        appRuntime: "native",
      }),
    },
    wallet,
  };
};
