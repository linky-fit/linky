import { createEvoluDeps, createRun } from "@evolu/web";
import type { AtomRegistry } from "effect/reactivity";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
import type {
  PlatformPorts,
  SecretRead,
} from "@linky-fit/linky-core/platform/ports";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
import {
  memoryKv,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { localStorageKv, withTabLockIfFree } from "../utils/storage";
import { npubCashServers } from "../utils/npubCashServer";
import { lnurlProxyOrigin } from "../lnurlPay";
import { MAIN_MINT_URL } from "../utils/mint";
import { nostrRelayConfig } from "../utils/nostrRelays";
import { onchainOperator } from "../app/lib/configuredOnchainOperator";
import { bundledRecommendedRelays } from "../utils/bundledRecommendedRelays";
import { getPrimaryBrowserLanguage } from "@linky-fit/linky/platform/browserLanguage.web";
import { requiresDeviceMotionPermission } from "../platform/deviceMotion";
import { webTelemetryFacts } from "../platform/runtime";
import {
  clearIdentitySecrets,
  adoptIdentitySecrets,
  persistSyncedActiveNostrIdentity,
  readStoredCashuMnemonic,
  writeStoredCashuMnemonic,
} from "../platform/identitySecrets";
import { localStorageKeyValueStore } from "../platform/linkshu/localStorageKeyValueStore";
import { migrateLegacyCashuLocalState } from "@linky-fit/linky/platform/linkshuStorageMigration.web";

export const testPlatformPorts = (
  overrides: Partial<PlatformPorts> = {},
): PlatformPorts => ({
  kv: localStorageKv,
  secrets: {
    read: (): Promise<SecretRead> => Promise.resolve({ _tag: "Missing" }),
    // Wrapped, so tests mocking identitySecrets without these exports still load.
    readCashuMnemonic: () => readStoredCashuMnemonic(),
    writeCashuMnemonic: (mnemonic) => writeStoredCashuMnemonic(mnemonic),
    adoptIdentity: (secrets) => adoptIdentitySecrets(secrets),
    persistActiveNsec: (write) => persistSyncedActiveNostrIdentity(write),
    clearIdentity: () => clearIdentitySecrets(),
  },
  config: {
    evoluRelayDefaults: [],
    isE2e: false,
    isDev: false,
    mainMintUrl: MAIN_MINT_URL,
    appVersion: "test",
    nostrRelays: nostrRelayConfig,
    npubCash: npubCashServers,
    lnurlProxyOrigin: lnurlProxyOrigin(),
    onchainOperator,
    recommendedRelays: bundledRecommendedRelays,
  },
  lifecycle: {
    reload: () => {},
    deferUpdateWhile: () => {},
    withTabLockIfFree,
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
  const { items, kv } = memoryKv(initial);
  return { items, ports: testPlatformPorts({ kv }) };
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
