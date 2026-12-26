import { saltedDigest } from "@linky-fit/linky-core/utils/saltedDigest";
import { Schema } from "effect";

/**
 * What a path names every value by: a digest keyed by the device's salt, so
 * whoever serves the page can neither read the value nor match a known one.
 * Only the device's own data resolves it.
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

/**
 * The item `id` names; `items` is null while the device is still loading them.
 * Each item costs a digest the first time, so the search stops at the match.
 */
export const resolveSaltedId = <A>(
  id: SaltedId,
  items: ReadonlyArray<A> | null,
  idOf: (item: A) => SaltedId,
): SaltedIdResolution<A> => {
  if (items === null) return { _tag: "Loading" };
  for (const item of items)
    if (idOf(item) === id) return { _tag: "Found", value: item };
  return { _tag: "NotFound" };
};
