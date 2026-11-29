import { saltedDigest } from "@linky-fit/linky-core/utils/saltedDigest";
import { Schema } from "effect";

/**
 * What a path names a value by when the value means something to a server (a
 * service URL, a peer's pubkey, text a peer chose): a digest keyed by the
 * device's salt, so whoever serves the page can neither read it nor match a
 * known one. Only the device's own data resolves it.
 */
export const SaltedId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{16}$/),
).pipe(Schema.brand("SaltedId"));
export type SaltedId = typeof SaltedId.Type;

export const isSaltedId = Schema.is(SaltedId);

export const saltedId = (value: string, salt: string): SaltedId =>
  SaltedId.make(saltedDigest(value, salt));

export type SaltedIdResolution<A> =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "Found"; readonly value: A };

/** The candidate `id` names; `candidates` is null while the device is still loading them. */
export const resolveSaltedId = <A>(
  id: SaltedId,
  candidates: ReadonlyArray<A> | null,
  idOf: (candidate: A) => SaltedId,
): SaltedIdResolution<A> => {
  if (candidates === null) return { _tag: "Loading" };
  const match = candidates.find((candidate) => idOf(candidate) === id);
  return match === undefined
    ? { _tag: "NotFound" }
    : { _tag: "Found", value: match };
};
