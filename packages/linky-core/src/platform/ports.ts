import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import type { OnchainOperator } from "../lib/onchainOperator";
import type { NostrRelayConfig } from "../utils/nostrRelays";
import type { RecommendedRelayLists } from "../utils/recommendedRelays";

/** Synchronous device-local storage that swallows storage failures (localStorage on the web). */
export interface KeyValuePort extends KeyValueStorage {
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

/** The device's secure storage: the native keystore in the native shells, localStorage on the web. */
export interface SecretsPort {
  readonly read: (key: string) => Promise<SecretRead>;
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
  readonly nostrRelays: NostrRelayConfig;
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
  /** False only while the device reports no network connection. */
  readonly isOnline: () => boolean;
}

/** Facts about the device the app runs on. */
export interface DevicePort {
  /** The device's first preferred language tag, lowercased; empty when it states none. */
  readonly preferredLanguage: () => string;
  /** Tilt features need the user to grant motion access first. */
  readonly requiresMotionPermission: () => boolean;
}

export interface PlatformPorts {
  readonly kv: KeyValuePort;
  readonly secrets: SecretsPort;
  readonly config: AppConfig;
  readonly lifecycle: LifecyclePort;
  readonly device: DevicePort;
}
