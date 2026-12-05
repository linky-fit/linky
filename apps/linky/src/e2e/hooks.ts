import type { OperationStatus } from "@linky-fit/linkshu";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import {
  isInspectorChannel,
  type CollectedInspectorRow,
} from "@linky-fit/linky-core/inspector/inspectorRows";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { Effect } from "effect";
import type { AtomRegistry } from "effect/reactivity";
import { router } from "expo-router";
import { useContext, useEffect } from "react";
import { localStorageKv } from "../platform/browserStorage.web";
import { appConfig } from "../platform/config";
import {
  browserLeaseLocks,
  makeLocalStorageKeyValueStore,
} from "../platform/linkshuStore.web";
import { readDeviceSalt } from "../navigation/deviceSalt";
import { legacyHashRedirect } from "../navigation/legacyHash";
import { openTab } from "../navigation/navigate";
import { isTab } from "../navigation/routes";
import { appInspector } from "../inspector/appInspector";
import { e2eBeaconFeed } from "./beaconFeed";
import { makeStoreHooks, type E2eStoreHooks } from "./storeHooks";

/** A persisted melt, its mint's melt quote, and how many proofs it still holds. */
export interface E2eMelt {
  readonly status: OperationStatus;
  readonly quoteId: string | null;
  readonly heldProofs: number;
}

/** What the Playwright suite reads through `window.__linkyE2E` from the Expo web build. */
export interface LinkyExpoE2eHooks extends E2eStoreHooks {
  /** How often the signed-in shell has mounted on this page load. */
  readonly shellMounts: () => number;
  /** The wallet's melts, as last read. */
  readonly melts: () => ReadonlyArray<E2eMelt>;
  /** The signed-in identity's npub, as last read. */
  readonly npub: () => string | null;
  /** The path, without its leading slash, that an old `#route` link opens on this device; null when it opens none. */
  readonly routePath: (route: string) => string | null;
  /** Opens an old `#route` link's path in the running app, as the tab bar or an in-app link would, without loading the page. */
  readonly navigate: (route: string) => void;
  /** Plays a beacon permission and sightings in, as native would report them. */
  readonly beacon: typeof e2eBeaconFeed;
  /** Claims a lease through the wallet's KeyValueStore; null while another tab holds it. */
  readonly tryAcquireLease: (
    key: string,
    ttlMs: number,
  ) => Promise<string | null>;
  /** The live inspector timeline's rows, optionally of one channel and tag. */
  readonly inspectorRows: (filter?: {
    readonly channel?: string;
    readonly tag?: string;
  }) => ReadonlyArray<CollectedInspectorRow>;
}

declare global {
  interface Window {
    __linkyE2E?: LinkyExpoE2eHooks;
  }
}

let shellMounts = 0;
let melts: ReadonlyArray<E2eMelt> = [];
let npub: string | null = null;
let registry: AtomRegistry.AtomRegistry | null = null;

const routePath = (route: string): string | null =>
  legacyHashRedirect(
    `${window.location.origin}/#${route}`,
    readDeviceSalt(localStorageKv),
  )?.slice(1) ?? null;

const tryAcquireLease = (key: string, ttlMs: number) =>
  Effect.runPromise(
    makeLocalStorageKeyValueStore(browserLeaseLocks(), () =>
      Promise.resolve(() => {}),
    ).tryAcquireLease(key, ttlMs),
  );

const navigate = (route: string): void => {
  const path = routePath(route);
  if (path === null) throw new Error(`#${route} opens no path`);
  // As the app's own push, opening the screen on top leaves it alone.
  if (window.location.pathname === `/${path}`) return;
  // A tab's path is its kind; the tab bar switches to it over the stack.
  if (isTab(path)) openTab(path, true);
  else router.push(`/${path}`);
};

if (appConfig.isE2e)
  window.__linkyE2E = {
    shellMounts: () => shellMounts,
    melts: () => melts,
    npub: () => npub,
    routePath,
    navigate,
    tryAcquireLease,
    inspectorRows: ({ channel, tag } = {}) =>
      appInspector.store
        .query(isInspectorChannel(channel) ? { channel } : {})
        .rows.filter((row) => tag === undefined || row.tag === tag),
    beacon: e2eBeaconFeed,
    ...makeStoreHooks(() => registry),
  };

export const useShellMountCount = (): void =>
  useEffect(() => {
    if (appConfig.isE2e) shellMounts += 1;
  }, []);

const useRegistryObserver = (): void => {
  const current = useContext(RegistryContext);
  useEffect(() => {
    registry = current;
    return () => {
      registry = null;
    };
  }, [current]);
};

/** Hands the store hooks the registry the booted app runs on. */
export const useE2eRegistry: () => void = appConfig.isE2e
  ? useRegistryObserver
  : () => {};

const useMeltsObserver = (): void => {
  const { operations, unspentProofs } = useWalletInventory();
  useEffect(() => {
    melts = operations
      .filter(({ kind }) => kind === "melt")
      .map(({ id, status, quoteId }) => ({
        status,
        quoteId,
        heldProofs: unspentProofs.filter(
          (proof) => proof.state === "held" && proof.operationId === id,
        ).length,
      }));
  }, [operations, unspentProofs]);
};

export const useE2eMelts: () => void = appConfig.isE2e
  ? useMeltsObserver
  : () => {};

const useNpubObserver = (): void => {
  const current = useAtomValue(currentNpubAtom);
  useEffect(() => {
    npub = current;
  }, [current]);
};

export const useE2eNpub: () => void = appConfig.isE2e
  ? useNpubObserver
  : () => {};
