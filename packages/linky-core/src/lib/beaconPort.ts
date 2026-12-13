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
  pks: ReadonlyArray<string>,
): ReadonlyArray<Pubkey> =>
  [...new Set(pks.map((p) => p.toLowerCase()))].filter(isPubkey);
type Unsub = () => void;
export interface BeaconPort {
  readonly permissionState: () => BeaconPermissionState;
  readonly takeStoppedByUser: () => boolean;
  readonly requestPermissions: () => boolean;
  readonly setIdentity: (pk: Pubkey) => void;
  readonly setKeys: (ks: ReadonlyArray<NativeBeaconKey>) => void;
  readonly setTrade: (t: BeaconTrade) => void;
  readonly start: () => void;
  readonly stop: () => void;
  readonly startIdentityScan: () => void;
  readonly stopIdentityScan: () => void;
  readonly onPermission: (l: (s: BeaconPermissionState) => void) => Unsub;
  readonly onStatus: (l: (s: NativeBeaconStatus) => void) => Unsub;
  readonly onNearby: (
    l: (cs: ReadonlyArray<NativeBeaconSighting>) => void,
  ) => Unsub;
  readonly onIdentities: (l: (pks: ReadonlyArray<Pubkey>) => void) => Unsub;
  readonly onOpenConversation: (l: (pk: Pubkey) => void) => Unsub;
  readonly onForeground: (l: () => void) => Unsub;
}
const noop = (): void => {};
const unsub = (): Unsub => noop;
export const noBeaconPort: BeaconPort = {
  permissionState: () => "unsupported",
  takeStoppedByUser: () => false,
  requestPermissions: () => false,
  setIdentity: noop,
  setKeys: noop,
  setTrade: noop,
  start: noop,
  stop: noop,
  startIdentityScan: noop,
  stopIdentityScan: noop,
  onPermission: unsub,
  onStatus: unsub,
  onNearby: unsub,
  onIdentities: unsub,
  onOpenConversation: unsub,
  onForeground: unsub,
};
