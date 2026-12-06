import { Option, Schema } from "effect";
import { Atom } from "effect/reactivity";
import type { KeyValuePort } from "../../platform/ports";
import { readKvJson } from "../../utils/storage";
import { platformAtom } from "../platform";

/**
 * A linky.fit address purchase the profile does not name yet, kept on the
 * device until it does, until npub.cash refuses a payment the wallet shows
 * paid, or until the user gives it up. `claiming` is written before the melt
 * starts: npub.cash sets the name for its payment token once the fee is
 * paid. `named`: npub.cash set the name; the profile is left.
 */
export const PendingOwnAddressClaim = Schema.Union([
  Schema.Struct({
    phase: Schema.Literal("claiming"),
    username: Schema.String,
    lightningAddress: Schema.String,
    /** npub.cash's JWT for this purchase; it does not expire. */
    paymentToken: Schema.String,
    /** The invoice the wallet pays, by which its melt records tell whether money left. */
    invoice: Schema.String,
    /** npub.cash's final refusal, kept while the wallet does not show the invoice paid. */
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
  const json = JSON.stringify(claim);
  return kv.trySetItem(keyOf(npub), json) && kv.getItem(keyOf(npub)) === json;
};

/** Every identity's pending claim on the device, as storage holds it now. */
export const readAllPendingOwnAddressClaims = (
  kv: KeyValuePort,
): ReadonlyArray<{
  readonly npub: string;
  readonly claim: PendingOwnAddressClaim;
}> =>
  kv.keys().flatMap((key) => {
    if (!key.startsWith(`${KEY_PREFIX}.`)) return [];
    const npub = key.slice(KEY_PREFIX.length + 1);
    const claim = readPendingOwnAddressClaim(kv, npub);
    return claim === null ? [] : [{ npub, claim }];
  });

/** The identity's pending claim as this page last wrote it or storage last changed. */
export const pendingOwnAddressClaimAtom = Atom.family((npub: string) =>
  Atom.keepAlive(
    Atom.writable(
      (get) => {
        const { kv } = get(platformAtom);
        const unsubscribe = kv.onChangedElsewhere?.(keyOf(npub), () =>
          get.setSelf(readPendingOwnAddressClaim(kv, npub)),
        );
        if (unsubscribe) get.addFinalizer(unsubscribe);
        return Option.getOrElse(get.self<PendingOwnAddressClaim | null>(), () =>
          readPendingOwnAddressClaim(kv, npub),
        );
      },
      (ctx, claim: PendingOwnAddressClaim | null) => ctx.setSelf(claim),
    ),
  ),
);

/** Bumped to ask the claim driver for a pass now, e.g. before signing out. */
export const ownAddressClaimNudgeAtom = Atom.keepAlive(Atom.make(0));
