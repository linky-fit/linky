import { Option, Schema } from "effect";
import { Atom } from "effect/reactivity";
import type { KeyValuePort } from "../../platform/ports";
import { readKvJson } from "../../utils/storage";
import { keep, platformAtom } from "../platform";
export const PendingOwnAddressClaim = Schema.Union([
  Schema.Struct({
    phase: Schema.Literal("claiming"),
    username: Schema.String,
    lightningAddress: Schema.String,
    paymentToken: Schema.String,
    invoice: Schema.String,
    refusal: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    phase: Schema.Literal("named"),
    username: Schema.String,
    lightningAddress: Schema.String,
  }),
]);
export type PendingOwnAddressClaim = typeof PendingOwnAddressClaim.Type;
const KEY_PREFIX = "linky.ownLightningAddressClaim.v1";
const keyOf = (npub: string) => `${KEY_PREFIX}.${npub}`;
export const readPendingOwnAddressClaim = (
  kv: KeyValuePort,
  npub: string,
): PendingOwnAddressClaim | null =>
  readKvJson(kv, keyOf(npub), Schema.NullOr(PendingOwnAddressClaim), null);
export const writePendingOwnAddressClaim = (
  kv: KeyValuePort,
  npub: string,
  claim: PendingOwnAddressClaim | null,
): boolean => {
  if (claim === null) {
    kv.removeItem(keyOf(npub));
    return true;
  }
  const json = JSON.stringify(claim);
  return kv.trySetItem(keyOf(npub), json) && kv.getItem(keyOf(npub)) === json;
};
export const readAllPendingOwnAddressClaims = (kv: KeyValuePort) =>
  kv.keys().flatMap((key) => {
    if (!key.startsWith(`${KEY_PREFIX}.`)) return [];
    const npub = key.slice(KEY_PREFIX.length + 1);
    const claim = readPendingOwnAddressClaim(kv, npub);
    return claim === null ? [] : [{ npub, claim }];
  });
export const pendingOwnAddressClaimAtom = Atom.family((npub: string) =>
  Atom.keepAlive(
    Atom.writable(
      (get) => {
        const { kv } = get(platformAtom);
        const stop = kv.onChangedElsewhere?.(keyOf(npub), () =>
          get.setSelf(readPendingOwnAddressClaim(kv, npub)),
        );
        if (stop) get.addFinalizer(stop);
        return Option.getOrElse(get.self<PendingOwnAddressClaim | null>(), () =>
          readPendingOwnAddressClaim(kv, npub),
        );
      },
      (ctx, claim: PendingOwnAddressClaim | null) => ctx.setSelf(claim),
    ),
  ),
);
export const ownAddressClaimNudgeAtom = keep(0);
