import { createIdFromString } from "@linky-fit/domain";
import { isPubkey, Pubkey, RelayUrl } from "@linky-fit/linkstr";
import { Effect, Schema } from "effect";
import type { LinkyStore } from "../model/store";
import { domainTableRepository } from "./domainRepository";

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

const PREFIX = "connectedApp/";
/** What the app claims must leave room for relays and permissions in a setting's 1000 characters. */
const MAX_NAME_LENGTH = 64;
const MAX_URL_LENGTH = 128;

const appJson = Schema.fromJsonString(ConnectedApp);
const decodeApp = Schema.decodeUnknownOption(appJson);
const encodeApp = Schema.encodeSync(appJson);
const keyFor = (owner: Pubkey) => PREFIX + owner;
const idFor = (owner: Pubkey, id: string) =>
  createIdFromString<"Setting">(JSON.stringify([keyFor(owner), id]));

const byAge = (a: ConnectedApp, b: ConnectedApp) =>
  a.connectedAtSec - b.connectedAtSec || a.id.localeCompare(b.id);

/** One private setting per connection of an identity. None of it is secret. */
export const makeConnectedAppsRepository = (store: LinkyStore) => {
  const table = domainTableRepository(store, "meta", "setting");
  const stored = Effect.map(table.all, (rows) =>
    rows
      .flatMap((row) => {
        if (!row.key?.startsWith(PREFIX)) return [];
        const owner = row.key.slice(PREFIX.length);
        const app = decodeApp(row.value);
        return isPubkey(owner) && app._tag === "Some"
          ? [{ owner, app: app.value }]
          : [];
      })
      .sort((a, b) => byAge(a.app, b.app)),
  );
  /** Of a client connected twice, only the last connection. */
  const all = Effect.map(stored, (rows) => [
    ...new Map(
      rows.map((row) => [row.owner + row.app.clientPubkey, row]),
    ).values(),
  ]);
  const removeRow = (owner: Pubkey, id: string) =>
    table
      .remove(idFor(owner, id))
      .pipe(Effect.catchTag("RowNotFound", () => Effect.void));
  /** Spares a later connection, which another device may have made meanwhile. */
  const removeOlder = (owner: Pubkey, app: ConnectedApp) =>
    Effect.gen(function* () {
      for (const row of yield* stored)
        if (
          row.owner === owner &&
          row.app.clientPubkey === app.clientPubkey &&
          byAge(row.app, app) < 0
        )
          yield* removeRow(owner, row.app.id);
    });

  return {
    subscribe: table.subscribe,
    all,
    /** Replaces the client's older connections. False when the id was used before. */
    add: (owner: Pubkey, app: ConnectedApp) =>
      Effect.gen(function* () {
        const replaced = (yield* all).find(
          (row) =>
            row.owner === owner && row.app.clientPubkey === app.clientPubkey,
        );
        const latest = {
          ...app,
          name: app.name?.slice(0, MAX_NAME_LENGTH) ?? null,
          url: app.url?.slice(0, MAX_URL_LENGTH) ?? null,
          // The clock of the device that made the replaced one may run ahead.
          connectedAtSec: Math.max(
            app.connectedAtSec,
            (replaced?.app.connectedAtSec ?? 0) + 1,
          ),
        };
        const added = yield* table.insertIfAbsent({
          id: idFor(owner, app.id),
          key: keyFor(owner),
          value: encodeApp(latest),
        });
        // Readers skip an older connection that could not be removed.
        if (added) yield* Effect.ignore(removeOlder(owner, latest));
        return added;
      }),
    /** Never brings back a connection another device removed. */
    update: (owner: Pubkey, app: ConnectedApp) =>
      table.update(idFor(owner, app.id), { value: encodeApp(app) }),
    /** Removes the client's older connections too, or one of them would show up again. */
    remove: (owner: Pubkey, app: ConnectedApp) =>
      Effect.andThen(removeOlder(owner, app), removeRow(owner, app.id)),
  };
};
