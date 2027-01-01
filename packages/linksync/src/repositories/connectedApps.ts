import { createIdFromString } from "@linky-fit/domain";
import { Pubkey, RelayUrl } from "@linky-fit/linkstr";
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
const isPubkey = Schema.is(Pubkey);
const keyFor = (owner: Pubkey) => PREFIX + owner;
const idFor = (owner: Pubkey, id: string) =>
  createIdFromString<"Setting">(JSON.stringify([keyFor(owner), id]));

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
      .sort(
        (a, b) =>
          a.app.connectedAtSec - b.app.connectedAtSec ||
          a.app.id.localeCompare(b.app.id),
      ),
  );
  const removeClient = (
    owner: Pubkey,
    clientPubkey: Pubkey,
    exceptId?: string,
  ) =>
    Effect.gen(function* () {
      for (const row of yield* stored) {
        const { app } = row;
        if (
          row.owner === owner &&
          app.clientPubkey === clientPubkey &&
          app.id !== exceptId
        )
          yield* table
            .remove(idFor(owner, app.id))
            .pipe(Effect.catchTag("RowNotFound", () => Effect.void));
      }
    });

  return {
    subscribe: table.subscribe,
    /** Of a client connected twice, only the last connection. */
    all: Effect.map(stored, (rows) => [
      ...new Map(
        rows.map((row) => [row.owner + row.app.clientPubkey, row]),
      ).values(),
    ]),
    /** Replaces the client's older connections. False when the id was used before. */
    add: (owner: Pubkey, app: ConnectedApp) =>
      Effect.gen(function* () {
        const added = yield* table.insertIfAbsent({
          id: idFor(owner, app.id),
          key: keyFor(owner),
          value: encodeApp({
            ...app,
            name: app.name?.slice(0, MAX_NAME_LENGTH) ?? null,
            url: app.url?.slice(0, MAX_URL_LENGTH) ?? null,
          }),
        });
        // Readers skip an older connection that could not be removed.
        if (added)
          yield* Effect.ignore(removeClient(owner, app.clientPubkey, app.id));
        return added;
      }),
    /** Never brings back a connection another device removed. */
    update: (owner: Pubkey, app: ConnectedApp) =>
      table.update(idFor(owner, app.id), { value: encodeApp(app) }),
    /** Removes the client's older connections too, or one of them would show up again. */
    remove: (owner: Pubkey, app: ConnectedApp) =>
      removeClient(owner, app.clientPubkey),
  };
};
