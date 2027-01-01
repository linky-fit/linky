import { createIdFromString } from "@linky-fit/domain";
import { isPubkey, Pubkey, RelayUrl } from "@linky-fit/linkstr";
import { Effect, Option, Schema } from "effect";
import type { LinkyStore } from "../model/store";
import { domainTableRepository, encodeInsert } from "./domainRepository";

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

/** What the user changed after connecting, each permission in its own row so devices don't undo each other's changes. */
const PermissionChange = Schema.Struct({
  appId: Schema.String,
  permission: Schema.String,
  allowed: Schema.Boolean,
});

const PREFIX = "connectedApp/";
/** What the app claims must leave room for relays and permissions in a setting's 1000 characters. */
const MAX_NAME_LENGTH = 64;
const MAX_URL_LENGTH = 128;

const appJson = Schema.fromJsonString(ConnectedApp);
const decodeApp = Schema.decodeUnknownOption(appJson);
const encodeApp = Schema.encodeSync(appJson);
const changeJson = Schema.fromJsonString(PermissionChange);
const decodeChange = Schema.decodeUnknownOption(changeJson);
const encodeChange = Schema.encodeSync(changeJson);
const keyFor = (owner: Pubkey) => PREFIX + owner;
const changeKeyFor = (owner: Pubkey) => `${keyFor(owner)}/permission`;
const idFor = (owner: Pubkey, ...path: ReadonlyArray<string>) =>
  createIdFromString<"Setting">(JSON.stringify([keyFor(owner), ...path]));

const byAge = (a: ConnectedApp, b: ConnectedApp) =>
  a.connectedAtSec - b.connectedAtSec || a.id.localeCompare(b.id);

/** Private settings: one per connection of an identity, one per permission changed since. None of it is secret. */
export const makeConnectedAppsRepository = (store: LinkyStore) => {
  const table = domainTableRepository(store, "meta", "setting");
  const connections = Effect.map(table.all, (rows) =>
    rows.flatMap((row) => {
      if (!row.key?.startsWith(PREFIX)) return [];
      const owner = row.key.slice(PREFIX.length);
      const app = Option.getOrNull(decodeApp(row.value));
      if (!isPubkey(owner) || app === null) return [];
      const changes = rows.flatMap(({ id, key, value }) => {
        if (key !== changeKeyFor(owner)) return [];
        const change = Option.getOrNull(decodeChange(value));
        return change?.appId === app.id ? [{ id, ...change }] : [];
      });
      const permissions = new Set(app.permissions);
      for (const { permission, allowed } of changes)
        if (allowed) permissions.add(permission);
        else permissions.delete(permission);
      return [
        {
          owner,
          app: { ...app, permissions: [...permissions] },
          rowIds: [row.id, ...changes.map(({ id }) => id)],
        },
      ];
    }),
  );
  /** Of a client connected twice, only the last connection. */
  const all = Effect.map(connections, (rows) => [
    ...new Map(
      rows
        .sort((a, b) => byAge(a.app, b.app))
        .map(({ owner, app }) => [owner + app.clientPubkey, { owner, app }]),
    ).values(),
  ]);
  /** Spares a later connection, which another device may have made meanwhile. */
  const removeUpTo = (owner: Pubkey, app: ConnectedApp, keptId?: string) =>
    Effect.gen(function* () {
      for (const row of yield* connections)
        if (
          row.owner === owner &&
          row.app.clientPubkey === app.clientPubkey &&
          row.app.id !== keptId &&
          byAge(row.app, app) <= 0
        )
          for (const id of row.rowIds)
            yield* Effect.catchTag(
              table.remove(id),
              "RowNotFound",
              () => Effect.void,
            );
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
        if (added) yield* Effect.ignore(removeUpTo(owner, latest, app.id));
        return added;
      }),
    /** Allows or revokes the permissions together; the app's others stay as any device left them. */
    setPermissions: (
      owner: Pubkey,
      appId: string,
      permissions: ReadonlyArray<string>,
      allowed: boolean,
    ) =>
      Effect.gen(function* () {
        const rows = yield* Effect.forEach(permissions, (permission) =>
          encodeInsert("setting", {
            id: idFor(owner, appId, permission),
            key: changeKeyFor(owner),
            value: encodeChange({ appId, permission, allowed }),
          }),
        );
        yield* store.write(
          "meta",
          "setting",
          rows.map((row) => ({ kind: "insert", row })),
        );
        yield* table.maybeRotate;
      }),
    /** Removes the client's older connections too, or one of them would show up again. */
    remove: (owner: Pubkey, app: ConnectedApp) => removeUpTo(owner, app),
  };
};
