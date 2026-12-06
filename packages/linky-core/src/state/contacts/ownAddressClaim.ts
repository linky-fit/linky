import { Option, Schema } from "effect";
import { Atom } from "effect/reactivity";
import type { KeyValuePort } from "../../platform/ports";
import { readKvJson } from "../../utils/storage";
import { platformAtom } from "../platform";

/**
 * A linky.fit address paid for or about to be paid for, kept on the device
 * until the profile names it, so a reload, a failed claim or a failed save
 * resumes it instead of losing the payment. Written before the melt starts.
 */
export const PendingOwnAddressClaim = Schema.Struct({
  username: Schema.String,
  lightningAddress: Schema.String,
  /** npub.cash's JWT for this purchase; it does not expire. */
  paymentToken: Schema.String,
  invoiceExpiresAtSec: Schema.Number,
  /** npub.cash already set the name; only the profile save is left. */
  claimed: Schema.Boolean,
});
export type PendingOwnAddressClaim = typeof PendingOwnAddressClaim.Type;

const KEY_PREFIX = "linky.ownLightningAddressClaim.v1";

/** The identity's own storage key, so a claim never crosses an identity switch. */
const keyOf = (npub: string) => `${KEY_PREFIX}.${npub}`;

export const readPendingOwnAddressClaim = (
  kv: KeyValuePort,
  npub: string,
): PendingOwnAddressClaim | null =>
  readKvJson(kv, keyOf(npub), Schema.NullOr(PendingOwnAddressClaim), null);

/** Stores the claim; false when the device refused the write, so nothing may be paid. */
export const writePendingOwnAddressClaim = (
  kv: KeyValuePort,
  npub: string,
  claim: PendingOwnAddressClaim | null,
): boolean => {
  if (claim === null) {
    kv.removeItem(keyOf(npub));
    return true;
  }
  return (
    kv.trySetItem(keyOf(npub), JSON.stringify(claim)) &&
    readPendingOwnAddressClaim(kv, npub)?.paymentToken === claim.paymentToken
  );
};

/** The identity's pending claim as this page last read or wrote it. */
export const pendingOwnAddressClaimAtom = Atom.family((npub: string) =>
  Atom.keepAlive(
    Atom.writable(
      (get) =>
        Option.getOrElse(get.self<PendingOwnAddressClaim | null>(), () =>
          readPendingOwnAddressClaim(get(platformAtom).kv, npub),
        ),
      (ctx, claim: PendingOwnAddressClaim | null) => ctx.setSelf(claim),
    ),
  ),
);
