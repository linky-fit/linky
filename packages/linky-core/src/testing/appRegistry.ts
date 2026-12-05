import type {
  KeyValuePort,
  PlatformPorts,
  SecretRead,
} from "../platform/ports";
import type {
  SessionSecrets,
  SessionState,
  SignedInSession,
} from "../platform/session";
import { makeAppRegistry } from "../registry";
import { inMemoryKeyValueStore } from "@linky-fit/linkshu";

/** A key-value port over a map the test can inspect. */
export const memoryKv = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  const kv: KeyValuePort = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    keys: () => [...items.keys()],
    trySetItem: (key, value) => {
      items.set(key, value);
      return true;
    },
  };
  return { items, kv };
};

/** Ports over an in-memory key-value store, with nothing in the secure store. */
export const testPlatformPorts = (
  overrides: Partial<PlatformPorts> = {},
): PlatformPorts => ({
  kv: memoryKv().kv,
  secrets: {
    read: (): Promise<SecretRead> => Promise.resolve({ _tag: "Missing" }),
    readCashuMnemonic: () => Promise.resolve(null),
    writeCashuMnemonic: () => Promise.resolve(),
    adoptIdentity: () => Promise.resolve(),
    persistActiveNsec: () => Promise.resolve(),
    clearIdentity: () => Promise.resolve(),
  },
  config: {
    evoluRelayDefaults: [],
    isE2e: false,
    isDev: false,
    mainMintUrl: "https://cashu.cz",
    appVersion: "test",
    nostrRelays: {
      allowInsecureLocalhostRelays: false,
      pinnedRelays: [],
      searchRelays: [],
    },
    npubCash: { serverUrl: "https://npub.linky.fit", upstreamUrl: null },
    lnurlProxyOrigin: null,
    onchainOperator: null,
    recommendedRelays: { nostr: [], evolu: [] },
  },
  lifecycle: {
    reload: () => {},
    deferUpdateWhile: () => {},
    withTabLockIfFree: ({ fn }) => fn(),
    isOnline: () => true,
  },
  device: {
    preferredLanguage: () => "",
    requiresMotionPermission: () => false,
    telemetryFacts: () => ({
      appHost: null,
      devicePlatform: "unknown",
      appRuntime: "web",
    }),
  },
  wallet: { keyValueStore: inMemoryKeyValueStore },
  ...overrides,
});

/** Ports over a key-value store whose items the test can inspect. */
export const memoryKvPorts = (initial: Record<string, string> = {}) => {
  const { items, kv } = memoryKv(initial);
  return { items, ports: testPlatformPorts({ kv }) };
};

export const signedInSession = (
  secrets: Partial<SessionSecrets> = {},
): SignedInSession => ({
  _tag: "SignedIn",
  secrets: {
    nsec: "nsec1test",
    appMnemonic: null,
    cashuMnemonic: null,
    slip39Seed: null,
    ...secrets,
  },
  degraded: false,
});

export const makeTestAppRegistry = ({
  ports = testPlatformPorts(),
  session = signedInSession(),
}: {
  readonly ports?: PlatformPorts;
  readonly session?: SessionState;
} = {}) => makeAppRegistry({ ports, session });
