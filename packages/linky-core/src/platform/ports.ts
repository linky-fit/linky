import type { KeyValueStore } from "@linky-fit/linkshu";
import type {
  PaymentTelemetryAppRuntime,
  PaymentTelemetryDevicePlatform,
} from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import type { Layer } from "effect";
import type { OnchainOperator } from "../lib/onchainOperator";
import type { NostrRelayConfig } from "../utils/nostrRelays";
import type { RecommendedRelayLists } from "../utils/recommendedRelays";

/** Synchronous device-local storage that swallows storage failures (localStorage on the web). */
export interface KeyValuePort extends KeyValueStorage {
  /** Every key the storage holds. */
  readonly keys: () => ReadonlyArray<string>;
  /** Like `setItem`, but false when storage refused the write (full or unavailable). */
  readonly trySetItem: (key: string, value: string) => boolean;
  /**
   * Calls `listener` whenever another tab or process changes `key`; returns
   * the unsubscribe. Absent where nothing else shares the storage.
   */
  readonly onChangedElsewhere?: (
    key: string,
    listener: () => void,
  ) => () => void;
}

export type SecretRead =
  | { readonly _tag: "Found"; readonly value: string }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Unavailable"; readonly cause: string };

/** The secrets a new or restored identity saves. */
export interface IdentitySecretsWrite {
  readonly appMnemonic: string;
  readonly cashuMnemonic: string;
  readonly identitySource: "custom" | "derived";
  readonly nsec: string;
  readonly slip39Seed: string;
  readonly switchedAtSec: number | null;
}

/** The device's secure storage: the native keystore in the native shells, localStorage on the web. */
export interface SecretsPort {
  readonly read: (key: string) => Promise<SecretRead>;
  /** The stored cashu mnemonic as saved now, which can postdate the session's read; null when absent or unreadable. */
  readonly readCashuMnemonic: () => Promise<string | null>;
  /** Saves a generated cashu mnemonic, first wiping the wallet state bound to a different one. */
  readonly writeCashuMnemonic: (mnemonic: string) => Promise<void>;
  /** Saves a signed-out device's new identity; rejects with `SecretsNotSaved` when the secure store did not keep it, so nothing signs in unsaved. */
  readonly adoptIdentity: (secrets: IdentitySecretsWrite) => Promise<void>;
  /** Makes an identity another device switched to this device's active one. */
  readonly persistActiveNsec: (
    write: Pick<
      IdentitySecretsWrite,
      "identitySource" | "nsec" | "switchedAtSec"
    >,
  ) => Promise<void>;
  /** Removes the identity's secrets and the wallet state bound to its cashu mnemonic. */
  readonly clearIdentity: () => Promise<void>;
}

/** The npub.cash hosts the wallet collects lightning address payments from. */
export interface NpubCashServers {
  /** Linky's own npubcash-server, behind every identity's `<npub>@linky.fit` address. */
  readonly serverUrl: string;
  /** npub.cash itself, which resolves the same npub; null sweeps only Linky's server. */
  readonly upstreamUrl: string | null;
}

/** Build-time settings, read once at boot. */
export interface AppConfig {
  /** Evolu relays the build pins for a fresh origin. */
  readonly evoluRelayDefaults: ReadonlyArray<string>;
  readonly isE2e: boolean;
  /** A development build, which may talk to local services over plain http. */
  readonly isDev: boolean;
  /** The mint a fresh wallet defaults to. */
  readonly mainMintUrl: string;
  /** The app's release version, reported with payment telemetry. */
  readonly appVersion: string;
  readonly nostrRelays: NostrRelayConfig;
  readonly npubCash: NpubCashServers;
  /** Where LNURL requests the device cannot make directly are proxied (`/api/lnurlp`); empty is the page's own origin, null has no proxy. */
  readonly lnurlProxyOrigin: string | null;
  /** The on-chain operator the build knows; null hides on-chain transfers. */
  readonly onchainOperator: OnchainOperator | null;
  /** The linky.fit relay recommendation the build ships with, until a fetched one is stored. */
  readonly recommendedRelays: typeof RecommendedRelayLists.Type;
}

export interface LifecyclePort {
  readonly reload: () => void;
  /** Holds back an app update's reload until `work` settles. */
  readonly deferUpdateWhile: (work: Promise<void>) => void;
  /**
   * Acquires the cross-tab shared wallet-work lock and holds back reloads until
   * the returned release callback runs; rejects when a local database wipe is pending.
   */
  readonly acquireWalletWorkGuard?: () => Promise<() => void>;
  /** Refuses new wallet work, as a pending reload does, until the returned resume runs. */
  readonly refuseWalletWork?: () => () => void;
  /**
   * The guard of a step inside wallet work, a lease: while work admitted by
   * `acquireWalletWorkGuard` runs, it is granted even once new work is
   * refused or a reload is pending, so admitted work can finish.
   */
  readonly continueWalletWork?: () => Promise<() => void>;
  /**
   * Runs `fn` unless a run under `key` is already going on in any tab or
   * process, and returns its result; `undefined` when it did not run.
   * `ttlMs` bounds a lock that has no process-scoped lease to fall back on.
   */
  readonly withTabLockIfFree: <T>(args: {
    readonly key: string;
    readonly ttlMs: number;
    readonly fn: () => Promise<T>;
  }) => Promise<T | undefined>;
  /** False only while the device reports no network connection. */
  readonly isOnline: () => boolean;
}

/** How payment telemetry describes the device and the app shell it runs in. */
export interface TelemetryDeviceFacts {
  /** The web host the app is served from; null outside a browser. */
  readonly appHost: string | null;
  readonly devicePlatform: PaymentTelemetryDevicePlatform;
  readonly appRuntime: PaymentTelemetryAppRuntime;
}

/** Facts about the device the app runs on. */
export interface DevicePort {
  /** The device's first preferred language tag, lowercased; empty when it states none. */
  readonly preferredLanguage: () => string;
  /** Tilt features need the user to grant motion access first. */
  readonly requiresMotionPermission: () => boolean;
  /** Read for each payment telemetry event. */
  readonly telemetryFacts: () => TelemetryDeviceFacts;
}

/** The wallet runtime's device-local storage. */
export interface WalletPort {
  /** linkshu's store for counters, leases, pending swaps and quotes; never synced. */
  readonly keyValueStore: Layer.Layer<KeyValueStore>;
  /** Runs before the wallet seed resolves, so the runtime reads storage in its current format. */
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
