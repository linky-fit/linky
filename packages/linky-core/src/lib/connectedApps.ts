import { LINKAUTH_PERMISSION } from "@linky-fit/linkauth/signer";
import {
  Pubkey,
  RelayUrl,
  requestsDeviceAuthorization,
  type NostrConnectRequest,
} from "@linky-fit/linkstr";
import { Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { readKvJson } from "../utils/storage";

const ConnectedApp = Schema.Struct({
  /** Derives the key Linky answers this app with. */
  id: Schema.NonEmptyString,
  clientPubkey: Pubkey,
  relays: Schema.Array(RelayUrl),
  /** Claimed by the app, unverified. */
  name: Schema.NullOr(Schema.String),
  /** Claimed by the app, unverified. */
  url: Schema.NullOr(Schema.String),
  /** NIP-46 permissions answered without asking, such as `sign_event:1`. */
  permissions: Schema.Array(Schema.String),
  connectedAtSec: Schema.Number,
});
export type ConnectedApp = typeof ConnectedApp.Type;

/** The connections belong to one identity and stay on this device. */
export const connectedAppsKey = (pubkey: string): string =>
  `linky.connected_apps.v1.${pubkey}`;

export const readConnectedApps = (
  kv: KeyValuePort,
  pubkey: string,
): ReadonlyArray<ConnectedApp> =>
  readKvJson(kv, connectedAppsKey(pubkey), Schema.Array(ConnectedApp), []);

/** False when storage did not keep the list. */
export const writeConnectedApps = (
  kv: KeyValuePort,
  pubkey: string,
  apps: ReadonlyArray<ConnectedApp>,
): boolean => kv.trySetItem(connectedAppsKey(pubkey), JSON.stringify(apps));

/**
 * Whether a `nostrconnect://` link asks for the one-shot site login instead of
 * a connection: only Linkauth clients name these permissions.
 */
export const asksForSiteLogin = (request: NostrConnectRequest): boolean =>
  request.perms.includes(LINKAUTH_PERMISSION) ||
  requestsDeviceAuthorization(request);
