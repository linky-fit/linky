import { KeyValueStore } from "@linky-fit/linkshu";
import {
  browserLeaseLocks,
  makeLocalStorageKeyValueStore,
} from "@linky-fit/linky/platform/linkshuStore.web";
import { Layer } from "effect";
import { acquireWalletWorkGuard } from "@linky-fit/linky/platform/pwaUpdate.web";

/** This page's wallet store, its leases held under the PWA update's wallet-work guard. */
export const makeWalletKeyValueStore = () =>
  makeLocalStorageKeyValueStore(browserLeaseLocks(), acquireWalletWorkGuard);

export const localStorageKeyValueStore: Layer.Layer<KeyValueStore> = Layer.sync(
  KeyValueStore,
  makeWalletKeyValueStore,
);
