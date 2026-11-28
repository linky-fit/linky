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

const memoryKv = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  const kv: KeyValuePort = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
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
  },
  config: {
    evoluRelayDefaults: [],
    isE2e: false,
    isDev: false,
    mainMintUrl: "https://cashu.cz",
    nostrRelays: { allowInsecureLocalhostRelays: false, pinnedRelays: [] },
    onchainOperator: null,
    recommendedRelays: { nostr: [], evolu: [] },
  },
  lifecycle: {
    reload: () => {},
    deferUpdateWhile: () => {},
    isOnline: () => true,
  },
  device: {
    preferredLanguage: () => "",
    requiresMotionPermission: () => false,
  },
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
