import { bip39MnemonicToSeed } from "@linky-fit/identity";
import * as Lsh from "@linky-fit/linkshu";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Clock, Effect, type Layer, Result } from "effect";
import { linkshuAppInspector, reportAppLog } from "./inspector";
import * as U from "./utils";
export interface BuildEnv {
  readonly evoluServerUrls?: string | undefined;
  readonly nostrRelays?: string | undefined;
  readonly nostrSearchRelays?: string | undefined;
  readonly allowInsecureLocalhostRelays: boolean;
  readonly mainMintUrl?: string | undefined;
  readonly npubCashServerUrl?: string | undefined;
  readonly npubCashUpstreamUrl?: string | undefined;
  readonly onchainOperatorNpub?: string | undefined;
}
const splitList = (v: string | undefined): string[] =>
  (v ?? "").split(",").map((u) => u.trim());
export const evoluRelayDefaultsFromEnv = (v: string | undefined): string[] =>
  splitList(v).filter((u) => u.startsWith("ws://") || u.startsWith("wss://"));
export const nostrRelayConfigFromEnv = (
  pinnedRelays: string | undefined,
  allowInsecureLocalhostRelays: boolean,
  searchRelays?: string | undefined,
): U.NostrRelayConfig => ({
  allowInsecureLocalhostRelays,
  pinnedRelays: splitList(pinnedRelays),
  searchRelays: splitList(searchRelays),
});
export const mainMintUrlFromEnv = (v: string | undefined): string =>
  (v ?? "").trim() || U.FALLBACK_PRODUCTION_MINT_URL;
export const presetMintsFromEnv = (
  mainMintUrl: string | undefined,
): string[] =>
  (mainMintUrl ?? "").trim()
    ? [(mainMintUrl ?? "").trim()]
    : [
        U.FALLBACK_PRODUCTION_MINT_URL,
        "https://testnut.cashu.space",
        ...U.PRODUCTION_MINTS.slice(1),
      ];
export const npubCashServersFromEnv = (
  serverUrl: string | undefined,
  upstreamUrl: string | undefined,
): NpubCashServers => ({
  serverUrl: serverUrl || "https://npub.linky.fit",
  upstreamUrl:
    upstreamUrl === undefined ? "https://npub.cash" : upstreamUrl || null,
});
export const pushServerUrlFromEnv = (v: string | undefined): string =>
  v?.trim() || "https://push.linky.fit";
export const PRIMAL_BLOSSOM_URL = "https://blossom.primal.net";
export const blossomServerUrlFromEnv = (v: string | undefined): string =>
  v?.trim() || PRIMAL_BLOSSOM_URL;
export const appConfigFromEnv = (
  env: BuildEnv,
  shell: Pick<
    AppConfig,
    "isE2e" | "isDev" | "appVersion" | "lnurlProxyOrigin" | "recommendedRelays"
  >,
): AppConfig => ({
  ...shell,
  evoluRelayDefaults: evoluRelayDefaultsFromEnv(env.evoluServerUrls),
  mainMintUrl: mainMintUrlFromEnv(env.mainMintUrl),
  nostrRelays: nostrRelayConfigFromEnv(
    env.nostrRelays,
    env.allowInsecureLocalhostRelays,
    env.nostrSearchRelays,
  ),
  npubCash: npubCashServersFromEnv(
    env.npubCashServerUrl,
    env.npubCashUpstreamUrl,
  ),
  onchainOperator: U.parseOnchainOperator(env.onchainOperatorNpub),
});
export interface SecretStore {
  readonly read: (key: string) => Promise<string | null>;
  readonly writeSet: (e: Readonly<Record<string, string>>) => Promise<void>;
  readonly remove: (key: string) => Promise<void>;
}
export class SecretsNotSaved extends Error {
  override readonly name = "SecretsNotSaved";
  readonly keys: ReadonlyArray<string>;
  constructor(keys: ReadonlyArray<string>) {
    super(`The device's secure storage did not save ${keys.join(", ")}`);
    this.keys = keys;
  }
}
export const IDENTITY_SECRET_KEYS = [
  U.NOSTR_NSEC_STORAGE_KEY,
  U.NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  U.NOSTR_SLIP39_SEED_STORAGE_KEY,
  U.CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  U.INITIAL_MNEMONIC_STORAGE_KEY,
] as const;
export interface ActiveNsecWrite {
  readonly identitySource: IdentitySecretsWrite["identitySource"];
  readonly nsec: string;
  readonly switchedAtSec: number | null;
}
export const wipeLinkshuSeedBoundState = async (
  wallet: WalletPort,
  mnemonic: string,
): Promise<void> => {
  wallet.prepareStorage?.();
  try {
    await Lsh.runLinkshu(
      {
        bip39Seed: Lsh.Bip39Seed.make(
          await Effect.runPromise(bip39MnemonicToSeed(mnemonic)),
        ),
        keyValueStore: wallet.keyValueStore,
        inspector: linkshuAppInspector,
      },
      Effect.flatMap(Lsh.Restore, (r) => r.wipeSeedBoundState),
    );
  } catch (error) {
    console.warn("[linky] linkshu seed-bound state wipe failed", error);
  }
};
export const makeIdentitySecrets = ({
  store,
  kv,
  wipeSeedBoundState,
}: {
  readonly store: SecretStore;
  readonly kv: KeyValuePort;
  readonly wipeSeedBoundState: (mnemonic: string) => Promise<void>;
}) => {
  const wipeIfChanged = async (next: string): Promise<void> => {
    const trimmed = next.trim();
    if (!trimmed) return;
    const cur = (await store.read(U.CASHU_BIP85_MNEMONIC_STORAGE_KEY))?.trim();
    if (cur !== trimmed) await wipeSeedBoundState(trimmed);
  };
  const writeVerified = async (e: Readonly<Record<string, string>>) => {
    await store.writeSet(e);
    const keys = Object.keys(e);
    const reads = await Promise.all(keys.map((k) => store.read(k)));
    const unsaved = keys.filter((k, i) => reads[i] !== e[k]);
    if (unsaved.length > 0) throw new SecretsNotSaved(unsaved);
  };
  const removeOwn = async (k: string, v: string): Promise<boolean> => {
    const holds = () =>
      store.read(k).then(
        (s) => s === v,
        () => true,
      );
    if (!(await holds())) return true;
    await store.remove(k).catch(() => undefined);
    return !(await holds());
  };
  const writeMarkers = ({
    identitySource,
    switchedAtSec,
  }: Pick<ActiveNsecWrite, "identitySource" | "switchedAtSec">) => {
    kv.setItem(U.NOSTR_IDENTITY_SOURCE_STORAGE_KEY, identitySource);
    if (switchedAtSec && switchedAtSec > 0)
      kv.setItem(
        U.NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
        String(switchedAtSec),
      );
    else kv.removeItem(U.NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY);
  };
  const accountEntries = (s: IdentitySecretsWrite) => ({
    [U.NOSTR_SLIP39_SEED_STORAGE_KEY]: s.slip39Seed,
    [U.CASHU_BIP85_MNEMONIC_STORAGE_KEY]: s.cashuMnemonic,
    [U.INITIAL_MNEMONIC_STORAGE_KEY]: s.appMnemonic,
  });
  return {
    readCashuMnemonic: () => store.read(U.CASHU_BIP85_MNEMONIC_STORAGE_KEY),
    writeCashuMnemonic: async (m: string) => {
      await wipeIfChanged(m);
      await store.writeSet({ [U.CASHU_BIP85_MNEMONIC_STORAGE_KEY]: m });
    },
    persistIdentity: async (s: IdentitySecretsWrite) => {
      await wipeIfChanged(s.cashuMnemonic);
      await store.writeSet({
        ...accountEntries(s),
        [U.NOSTR_NSEC_STORAGE_KEY]: s.nsec,
      });
      writeMarkers(s);
    },
    adoptIdentity: async (s: IdentitySecretsWrite) => {
      await wipeIfChanged(s.cashuMnemonic);
      const acct = accountEntries(s);
      const all = { ...acct, [U.NOSTR_NSEC_STORAGE_KEY]: s.nsec };
      try {
        await writeVerified(acct);
        await writeVerified(all);
      } catch (error) {
        if (await removeOwn(U.NOSTR_NSEC_STORAGE_KEY, s.nsec))
          await Promise.allSettled(
            Object.entries(acct).map(([k, v]) => removeOwn(k, v)),
          );
        throw error instanceof SecretsNotSaved
          ? error
          : new SecretsNotSaved(Object.keys(all));
      }
      writeMarkers(s);
    },
    persistActiveNsec: async (w: ActiveNsecWrite) => {
      await store.writeSet({ [U.NOSTR_NSEC_STORAGE_KEY]: w.nsec });
      writeMarkers(w);
    },
    clearIdentity: async () => {
      const cur = (
        await store.read(U.CASHU_BIP85_MNEMONIC_STORAGE_KEY)
      )?.trim();
      if (cur) await wipeSeedBoundState(cur);
      await Promise.all(IDENTITY_SECRET_KEYS.map(store.remove));
      kv.removeItem(U.NOSTR_IDENTITY_SOURCE_STORAGE_KEY);
      kv.removeItem(U.NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY);
      U.forgetRecoveredMasterSecret();
    },
  };
};
export type IdentitySecrets = ReturnType<typeof makeIdentitySecrets>;
export interface KeyValuePort extends KeyValueStorage {
  readonly keys: () => ReadonlyArray<string>;
  readonly trySetItem: (key: string, value: string) => boolean;
  readonly onChangedElsewhere?: (
    key: string,
    listener: () => void,
  ) => () => void;
}
export type SecretRead =
  | { readonly _tag: "Found"; readonly value: string }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Unavailable"; readonly cause: string };
export interface IdentitySecretsWrite {
  readonly appMnemonic: string;
  readonly cashuMnemonic: string;
  readonly identitySource: "custom" | "derived";
  readonly nsec: string;
  readonly slip39Seed: string;
  readonly switchedAtSec: number | null;
}
export interface SecretsPort {
  readonly read: (key: string) => Promise<SecretRead>;
  readonly readCashuMnemonic: () => Promise<string | null>;
  readonly writeCashuMnemonic: (mnemonic: string) => Promise<void>;
  readonly adoptIdentity: (secrets: IdentitySecretsWrite) => Promise<void>;
  readonly persistActiveNsec: (write: ActiveNsecWrite) => Promise<void>;
  readonly clearIdentity: () => Promise<void>;
}
export interface NpubCashServers {
  readonly serverUrl: string;
  readonly upstreamUrl: string | null;
}
export interface AppConfig {
  readonly evoluRelayDefaults: ReadonlyArray<string>;
  readonly isE2e: boolean;
  readonly isDev: boolean;
  readonly mainMintUrl: string;
  readonly appVersion: string;
  readonly nostrRelays: U.NostrRelayConfig;
  readonly npubCash: NpubCashServers;
  readonly lnurlProxyOrigin: string | null;
  readonly onchainOperator: U.OnchainOperator | null;
  readonly recommendedRelays: typeof U.RecommendedRelayLists.Type;
}
export interface LifecyclePort {
  readonly reload: () => void;
  readonly deferUpdateWhile: (work: Promise<void>) => void;
  readonly acquireWalletWorkGuard?: () => Promise<() => void>;
  readonly walletWorkSettled?: () => Promise<void>;
  readonly withTabLockIfFree: <T>(args: {
    readonly key: string;
    readonly ttlMs: number;
    readonly fn: () => Promise<T>;
  }) => Promise<T | undefined>;
  readonly isOnline: () => boolean;
}
export interface DevicePort {
  readonly preferredLanguage: () => string;
  readonly requiresMotionPermission: () => boolean;
}
export interface WalletPort {
  readonly keyValueStore: Layer.Layer<Lsh.KeyValueStore>;
  readonly prepareStorage?: () => void;
}
export interface PlatformPorts {
  readonly kv: KeyValuePort;
  readonly secrets: SecretsPort;
  readonly config: AppConfig;
  readonly lifecycle: LifecyclePort;
  readonly device: DevicePort;
  readonly wallet: WalletPort;
}
export interface SessionSecrets {
  readonly nsec: string;
  readonly appMnemonic: string | null;
  readonly cashuMnemonic: string | null;
  readonly slip39Seed: string | null;
}
export type SessionState =
  | { readonly _tag: "SignedOut" }
  | {
      readonly _tag: "SignedIn";
      readonly secrets: SessionSecrets;
      readonly degraded: false;
    }
  | {
      readonly _tag: "SignedIn";
      readonly secrets: SessionSecrets;
      readonly degraded: true;
      readonly cause: string;
      readonly unreadable: ReadonlySet<keyof SessionSecrets>;
    }
  | { readonly _tag: "SecretsUnavailable"; readonly cause: string };
export type SignedInSession = Extract<
  SessionState,
  { readonly _tag: "SignedIn" }
>;
export type HeldIdentity = "held" | "none" | "unknown";
const SECRET_KEYS = {
  nsec: U.NOSTR_NSEC_STORAGE_KEY,
  appMnemonic: U.INITIAL_MNEMONIC_STORAGE_KEY,
  cashuMnemonic: U.CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  slip39Seed: U.NOSTR_SLIP39_SEED_STORAGE_KEY,
} as const;
const readWithTimeout = async (
  secrets: SecretsPort,
  key: string,
): Promise<SecretRead> => {
  let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    return await Promise.race([
      secrets.read(key),
      new Promise<SecretRead>((resolve) => {
        timer = globalThis.setTimeout(
          () => resolve({ _tag: "Unavailable", cause: "timed out" }),
          5_000,
        );
      }),
    ]);
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }
};
interface KeyRead {
  readonly name: keyof SessionSecrets;
  readonly key: string;
  readonly value: string | null;
  readonly failure: string | null;
}
const readKey = async (
  { secrets, kv }: Pick<PlatformPorts, "secrets" | "kv">,
  name: keyof SessionSecrets,
): Promise<KeyRead> => {
  const key = SECRET_KEYS[name];
  const r = await readWithTimeout(secrets, key);
  return r._tag === "Found"
    ? { name, key, value: r.value, failure: null }
    : {
        name,
        key,
        value: U.asNonEmptyString(kv.getItem(key)),
        failure: r._tag === "Unavailable" ? r.cause : null,
      };
};
export const heldIdentity = async ({
  secrets,
  kv,
}: Pick<PlatformPorts, "secrets" | "kv">): Promise<HeldIdentity> => {
  const r = await readWithTimeout(secrets, SECRET_KEYS.nsec).catch(
    (c: unknown): SecretRead => ({ _tag: "Unavailable", cause: String(c) }),
  );
  if (r._tag === "Found" || U.asNonEmptyString(kv.getItem(SECRET_KEYS.nsec)))
    return "held";
  return r._tag === "Unavailable" ? "unknown" : "none";
};
const describeFailures = (reads: ReadonlyArray<KeyRead>): string =>
  reads.map(({ key, failure }) => `${key}: ${failure}`).join("; ");
export const loadSession = async (
  ports: PlatformPorts,
): Promise<SessionState> => {
  const [nsec, appMnemonic, cashuMnemonic, slip39Seed] = await Promise.all([
    readKey(ports, "nsec"),
    readKey(ports, "appMnemonic"),
    readKey(ports, "cashuMnemonic"),
    readKey(ports, "slip39Seed"),
  ]);
  const failed = [nsec, appMnemonic, cashuMnemonic, slip39Seed].filter(
    (r) => r.failure !== null,
  );
  const keys = failed.map((r) => r.key);
  if (nsec.value === null) {
    if (nsec.failure === null) return { _tag: "SignedOut" };
    reportAppLog({
      tag: "session.secretsUnavailable",
      summary: "Secure storage failed and holds no fallback identity",
      payload: { keys },
    });
    return { _tag: "SecretsUnavailable", cause: describeFailures(failed) };
  }
  const secrets: SessionSecrets = {
    nsec: nsec.value,
    appMnemonic: appMnemonic.value,
    cashuMnemonic: cashuMnemonic.value,
    slip39Seed: slip39Seed.value,
  };
  if (failed.length === 0)
    return { _tag: "SignedIn", secrets, degraded: false };
  const unreadable = failed.filter((r) => r.value === null);
  reportAppLog({
    tag: "session.secretsDegraded",
    summary: `Secure storage failed for ${failed.length} secrets; using their localStorage copies`,
    payload: { keys, unreadable: unreadable.map((r) => r.key) },
  });
  return {
    _tag: "SignedIn",
    secrets,
    degraded: true,
    cause: describeFailures(failed),
    unreadable: new Set(unreadable.map((r) => r.name)),
  };
};
export interface SyncStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
  readonly keys: () => ReadonlyArray<string>;
}
export type Leases = Pick<
  Lsh.KeyValueStoreService,
  "tryAcquireLease" | "renewLease" | "releaseLease"
>;
export type AcquireWalletWorkGuard = () => Promise<() => void>;
const VAL_PFX = "linky.linkshu.value.";
const LEASE_PFX = "linky.linkshu.lease.";
interface LeaseRecord {
  readonly expiresAtMs: number;
  readonly lease: string;
}
const isLeaseRecord = (v: unknown): v is LeaseRecord =>
  U.isRecord(v) &&
  typeof v.lease === "string" &&
  typeof v.expiresAtMs === "number";
export const storageLeases = (storage: SyncStorage): Leases => {
  const read = (k: string): LeaseRecord | null => {
    const raw = storage.getItem(k);
    if (raw === null) return null;
    try {
      const p: unknown = JSON.parse(raw);
      return isLeaseRecord(p) ? p : null;
    } catch {
      return null;
    }
  };
  const write = (k: string, r: LeaseRecord) =>
    storage.setItem(k, JSON.stringify(r));
  return {
    tryAcquireLease: (key, ttlMs) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const k = LEASE_PFX + key;
        const held = read(k);
        if (held !== null && held.expiresAtMs > now) return null;
        const lease = Lsh.LeaseId.make(crypto.randomUUID());
        write(k, { expiresAtMs: now + ttlMs, lease });
        return read(k)?.lease === lease ? lease : null;
      }),
    renewLease: (key, lease, ttlMs) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const k = LEASE_PFX + key;
        if (read(k)?.lease === lease)
          write(k, { expiresAtMs: now + ttlMs, lease });
      }),
    releaseLease: (key, lease) =>
      Effect.sync(() => {
        const k = LEASE_PFX + key;
        if (read(k)?.lease === lease) storage.removeItem(k);
      }),
  };
};
const withWalletWorkGuard = (
  leases: Leases,
  acquireGuard: AcquireWalletWorkGuard,
): Leases => {
  const guards = new Map<
    Lsh.LeaseId,
    { readonly key: string; readonly release: () => void }
  >();
  return {
    tryAcquireLease: (key, ttlMs) =>
      Effect.gen(function* () {
        const guard = yield* Effect.result(
          Effect.tryPromise({ try: acquireGuard, catch: (e) => e }),
        );
        if (Result.isFailure(guard)) return null;
        const release = guard.success;
        const lease = yield* Effect.catchCause(
          leases.tryAcquireLease(key, ttlMs),
          (cause) => (release(), Effect.failCause(cause)),
        );
        if (lease === null) {
          release();
          return null;
        }
        guards.set(lease, { key, release });
        return lease;
      }),
    renewLease: leases.renewLease,
    releaseLease: (key, lease) =>
      Effect.ensuring(
        leases.releaseLease(key, lease),
        Effect.sync(() => {
          const entry = guards.get(lease);
          if (entry?.key !== key) return;
          guards.delete(lease);
          entry.release();
        }),
      ),
  };
};
export const makeStorageKeyValueStore = ({
  storage,
  leases = storageLeases(storage),
  acquireGuard,
}: {
  readonly storage: SyncStorage;
  readonly leases?: Leases;
  readonly acquireGuard: AcquireWalletWorkGuard;
}): Lsh.KeyValueStoreService => ({
  get: (k) => Effect.sync(() => storage.getItem(VAL_PFX + k)),
  set: (k, v) => Effect.sync(() => storage.setItem(VAL_PFX + k, v)),
  remove: (k) => Effect.sync(() => storage.removeItem(VAL_PFX + k)),
  listKeys: (p) =>
    Effect.sync(() =>
      storage
        .keys()
        .filter((k) => k.startsWith(VAL_PFX + p))
        .map((k) => k.slice(VAL_PFX.length)),
    ),
  ...withWalletWorkGuard(leases, acquireGuard),
});
