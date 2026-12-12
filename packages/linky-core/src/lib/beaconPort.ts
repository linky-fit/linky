import { isPubkey, Pubkey } from "@linky-fit/linkstr";
import { Schema } from "effect";
import type { BeaconTrade } from "./beaconSettings";

export const BeaconPermissionState = Schema.Literals([
  "granted",
  "denied",
  "prompt",
  "unsupported",
]);
export type BeaconPermissionState = typeof BeaconPermissionState.Type;

export const NativeBeaconStatus = Schema.Struct({
  running: Schema.Boolean,
  bluetoothOn: Schema.Boolean,
  advertising: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
export type NativeBeaconStatus = typeof NativeBeaconStatus.Type;

const NativeBeaconSighting = Schema.Struct({
  pubkey: Pubkey,
  state: Schema.Literals(["nearby", "buy", "sell"]),
  lastSeenMs: Schema.Number,
});
export type NativeBeaconSighting = typeof NativeBeaconSighting.Type;

export interface NativeBeaconKey {
  readonly pubkey: Pubkey;
  readonly beaconKeyHex: string;
  readonly priority: number;
  readonly name: string;
}

export const BeaconPermissionEvent = Schema.Struct({
  state: BeaconPermissionState,
});
export const BeaconNearbyEvent = Schema.Struct({
  contacts: Schema.Array(NativeBeaconSighting),
});
export const BeaconIdentitiesEvent = Schema.Struct({
  pubkeys: Schema.Array(Schema.String),
});
export const BeaconOpenConversationEvent = Schema.Struct({ pubkey: Pubkey });

export const beaconIdentitiesOf = (
  pubkeys: ReadonlyArray<string>,
): ReadonlyArray<Pubkey> =>
  [...new Set(pubkeys.map((p) => p.toLowerCase()))].filter(isPubkey);

type Unsubscribe = () => void;

export interface BeaconPort {
  readonly permissionState: () => BeaconPermissionState;
  readonly takeStoppedByUser: () => boolean;
  readonly requestPermissions: () => boolean;
  readonly setIdentity: (pubkey: Pubkey) => void;
  readonly setKeys: (keys: ReadonlyArray<NativeBeaconKey>) => void;
  readonly setTrade: (trade: BeaconTrade) => void;
  readonly start: () => void;
  readonly stop: () => void;
  readonly startIdentityScan: () => void;
  readonly stopIdentityScan: () => void;
  readonly onPermission: (
    listener: (state: BeaconPermissionState) => void,
  ) => Unsubscribe;
  readonly onStatus: (
    listener: (status: NativeBeaconStatus) => void,
  ) => Unsubscribe;
  readonly onNearby: (
    listener: (contacts: ReadonlyArray<NativeBeaconSighting>) => void,
  ) => Unsubscribe;
  readonly onIdentities: (
    listener: (pubkeys: ReadonlyArray<Pubkey>) => void,
  ) => Unsubscribe;
  readonly onOpenConversation: (
    listener: (pubkey: Pubkey) => void,
  ) => Unsubscribe;
  readonly onForeground: (listener: () => void) => Unsubscribe;
}

const ignore = (): void => {};
const unsub = (): Unsubscribe => ignore;

export const noBeaconPort: BeaconPort = {
  permissionState: () => "unsupported",
  takeStoppedByUser: () => false,
  requestPermissions: () => false,
  setIdentity: ignore,
  setKeys: ignore,
  setTrade: ignore,
  start: ignore,
  stop: ignore,
  startIdentityScan: ignore,
  stopIdentityScan: ignore,
  onPermission: unsub,
  onStatus: unsub,
  onNearby: unsub,
  onIdentities: unsub,
  onOpenConversation: unsub,
  onForeground: unsub,
};
