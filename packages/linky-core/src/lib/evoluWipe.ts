import { OwnerId } from "@linky-fit/linksync";
import { Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { readKvJson } from "../utils/storage";
export const EVOLU_WIPE_PENDING_STORAGE_KEY = "linky.evolu.wipePending.v1";
const PendingWipe = Schema.Struct({
  ownerId: Schema.declare((v): v is OwnerId => OwnerId.is(v)),
  token: Schema.String,
});
export const writePendingEvoluWipe = (
  kv: KeyValuePort,
  ownerId: OwnerId,
): boolean =>
  kv.trySetItem(
    EVOLU_WIPE_PENDING_STORAGE_KEY,
    JSON.stringify({
      ownerId,
      token:
        globalThis.crypto?.randomUUID?.() ??
        `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    }),
  );
export const readPendingEvoluWipe = (kv: KeyValuePort) =>
  readKvJson(
    kv,
    EVOLU_WIPE_PENDING_STORAGE_KEY,
    Schema.NullOr(PendingWipe),
    null,
  );
