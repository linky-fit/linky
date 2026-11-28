import { OwnerId } from "@linky-fit/linksync";
import { Schema } from "effect";
import {
  safeLocalStorageGetJson,
  tryLocalStorageSet,
} from "@linky-fit/linky/platform/browserStorage.web";

export * from "@linky-fit/linky/platform/browserStorage.web";

/** Set before reloading tabs to delete one account's local Evolu database before mounting `<App />`. */
export const EVOLU_WIPE_PENDING_STORAGE_KEY = "linky.evolu.wipePending.v1";

const OwnerIdSchema = Schema.declare((value): value is OwnerId =>
  OwnerId.is(value),
);

const PendingEvoluWipeSchema = Schema.Struct({
  ownerId: OwnerIdSchema,
  token: Schema.String,
});

export type PendingEvoluWipe = Schema.Schema.Type<
  typeof PendingEvoluWipeSchema
>;

/** Persists a pending local wipe bound to `ownerId`; returns false if storage refused the write. */
export const writePendingEvoluWipe = (ownerId: OwnerId): boolean => {
  const token =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return tryLocalStorageSet(
    EVOLU_WIPE_PENDING_STORAGE_KEY,
    JSON.stringify({ ownerId, token }),
  );
};

export const readPendingEvoluWipe = (): PendingEvoluWipe | null =>
  safeLocalStorageGetJson(
    EVOLU_WIPE_PENDING_STORAGE_KEY,
    Schema.NullOr(PendingEvoluWipeSchema),
    null,
  );
