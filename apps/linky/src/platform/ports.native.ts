import { KeyValueStore } from "@linky-fit/linkshu";
import * as Plat from "@linky-fit/linky-core/platform";
import { Layer } from "effect";
import { getLocales } from "expo-localization";
import * as Network from "expo-network";
import { appConfig } from "./config";
import { restartApp } from "./device.native";
import {
  finishPendingSignOut,
  isSignOutPending,
  wipeDeviceData,
} from "./deviceData.native";
import {
  deviceKv,
  deviceSecureStore,
  deviceStorage,
} from "./nativeLowLevel.native";
import {
  makeNativeSecrets,
  makeTabLock,
  makeWalletWork,
} from "./platformShared";
export { finishPendingSignOut, isSignOutPending, wipeDeviceData };
const watchConnection = (): (() => boolean) => {
  let connected: boolean | undefined;
  const update = (s: Network.NetworkState) => {
    connected = s.isConnected;
  };
  Network.addNetworkStateListener(update);
  void Network.getNetworkStateAsync().then(update, () => {});
  return () => connected !== false;
};
export const makePlatformPorts = (): Plat.PlatformPorts => {
  const walletWork = makeWalletWork(restartApp);
  const wallet: Plat.WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      Plat.makeStorageKeyValueStore({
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
      ...Plat.makeIdentitySecrets({
        store: secrets.store,
        kv: deviceKv,
        wipeSeedBoundState: (m) => Plat.wipeLinkshuSeedBoundState(wallet, m),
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
