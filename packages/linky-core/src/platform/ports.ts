import type { KeyValueStore } from "@linky-fit/linkshu";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import type { Layer } from "effect";
import type { OnchainOperator } from "../lib/onchainOperator";
import type { NostrRelayConfig } from "../utils/nostrRelays";
import type { RecommendedRelayLists } from "../utils/recommendedRelays";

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
  readonly persistActiveNsec: (
    write: Pick<
      IdentitySecretsWrite,
      "identitySource" | "nsec" | "switchedAtSec"
    >,
  ) => Promise<void>;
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
  readonly nostrRelays: NostrRelayConfig;
  readonly npubCash: NpubCashServers;
  readonly lnurlProxyOrigin: string | null;
  readonly onchainOperator: OnchainOperator | null;
  readonly recommendedRelays: typeof RecommendedRelayLists.Type;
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
  readonly keyValueStore: Layer.Layer<KeyValueStore>;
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
