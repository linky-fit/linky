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

export type NativeBeaconTrade = BeaconTrade;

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

/** One row of the table `setKeys` replaces; `priority` 0 is advertised first. */
export interface NativeBeaconKey {
  readonly pubkey: Pubkey;
  readonly beaconKeyHex: string;
  readonly priority: number;
  readonly name: string;
}

/** The events native beacon code sends, by the name both shells give them. */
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

/** Identity packets come from anyone, so a malformed pubkey is dropped rather than failing the snapshot. */
export const beaconIdentitiesOf = (
  pubkeys: ReadonlyArray<string>,
): ReadonlyArray<Pubkey> =>
  [...new Set(pubkeys.map((pubkey) => pubkey.toLowerCase()))].filter(isPubkey);

type Unsubscribe = () => void;

/** The device's Bluetooth beacon, as the beacon store drives it; each app implements it over its native code. */
export interface BeaconPort {
  /** The last permission state the port knows; a port that learns it asynchronously reports the fresh one through `onPermission`. */
  readonly permissionState: () => BeaconPermissionState;
  /** Whether the service's own Stop action ran since the last call; reading clears it. */
  readonly takeStoppedByUser: () => boolean;
  /** Asks the user; the answer arrives through `onPermission`. False when there was nothing to ask. */
  readonly requestPermissions: () => boolean;
  /** The own pubkey the identity set broadcasts while the app is in the foreground. */
  readonly setIdentity: (pubkey: Pubkey) => void;
  readonly setKeys: (keys: ReadonlyArray<NativeBeaconKey>) => void;
  readonly setTrade: (trade: NativeBeaconTrade) => void;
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
  /** Calls `listener` each time the app comes back to the foreground. */
  readonly onForeground: (listener: () => void) => Unsubscribe;
}

const ignore = (): void => {};
const unsubscribed = (): Unsubscribe => ignore;

/** A device without a beacon: the web. */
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
  onPermission: unsubscribed,
  onStatus: unsubscribed,
  onNearby: unsubscribed,
  onIdentities: unsubscribed,
  onOpenConversation: unsubscribed,
  onForeground: unsubscribed,
};
