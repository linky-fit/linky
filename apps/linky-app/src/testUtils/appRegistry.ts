import { createEvoluDeps, createRun } from "@evolu/web";
import type { AtomRegistry } from "effect/reactivity";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
import type {
  PlatformPorts,
  SecretRead,
} from "@linky-fit/linky-core/platform/ports";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
import { signedInSession } from "@linky-fit/linky-core/testing/appRegistry";
import { localStorageKv } from "../utils/storage";
import { MAIN_MINT_URL } from "../utils/mint";
import { nostrRelayConfig } from "../utils/nostrRelays";
import { onchainOperator } from "../app/lib/configuredOnchainOperator";
import { bundledRecommendedRelays } from "../utils/bundledRecommendedRelays";
import { getPrimaryBrowserLanguage } from "../platform/browserLanguage";
import { requiresDeviceMotionPermission } from "../platform/deviceMotion";
import { webTelemetryFacts } from "../platform/runtime";
import {
  readStoredCashuMnemonic,
  writeStoredCashuMnemonic,
} from "../platform/identitySecrets";
import { localStorageKeyValueStore } from "../platform/linkshu/localStorageKeyValueStore";
import { migrateLegacyCashuLocalState } from "../app/migrations/linkshuStorageMigration";

export const testPlatformPorts = (
  overrides: Partial<PlatformPorts> = {},
): PlatformPorts => ({
  kv: localStorageKv,
  secrets: {
    read: (): Promise<SecretRead> => Promise.resolve({ _tag: "Missing" }),
    // Wrapped, so tests mocking identitySecrets without these exports still load.
    readCashuMnemonic: () => readStoredCashuMnemonic(),
    writeCashuMnemonic: (mnemonic) => writeStoredCashuMnemonic(mnemonic),
  },
  config: {
    evoluRelayDefaults: [],
    isE2e: false,
    isDev: false,
    mainMintUrl: MAIN_MINT_URL,
    appVersion: "test",
    nostrRelays: nostrRelayConfig,
    onchainOperator,
    recommendedRelays: bundledRecommendedRelays,
  },
  lifecycle: {
    reload: () => {},
    deferUpdateWhile: () => {},
    isOnline: () =>
      typeof navigator === "undefined" || navigator.onLine !== false,
  },
  device: {
    preferredLanguage: getPrimaryBrowserLanguage,
    requiresMotionPermission: () => requiresDeviceMotionPermission(),
    telemetryFacts: webTelemetryFacts,
  },
  wallet: {
    keyValueStore: localStorageKeyValueStore,
    prepareStorage: migrateLegacyCashuLocalState,
  },
  ...overrides,
});

/** Ports over a key-value store whose items the test can inspect. */
export const memoryKvPorts = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  const ports = testPlatformPorts({
    kv: {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
    },
  });
  return { items, ports };
};

export const makeTestAppRegistry = ({
  ports = testPlatformPorts(),
  session = signedInSession(),
}: {
  readonly ports?: PlatformPorts;
  readonly session?: SessionState;
} = {}) => makeAppRegistry({ ports, session });

/**
 * Opens the session's database the way main.tsx does; the test mocks
 * `openLinkyEvolu` and `openLinkyStore`, and runs in jsdom, which Evolu's web
 * deps need.
 */
export const openTestEvolu = (registry: AtomRegistry.AtomRegistry) =>
  openSessionEvolu(registry, createRun(createEvoluDeps()), {
    memoryOnly: false,
  });
