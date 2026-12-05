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

/** A list's items by their `SaltedId`, built once per list. */
export const saltedIndex = <A>(
  items: ReadonlyArray<A>,
  idOf: (item: A) => SaltedId,
): ReadonlyMap<SaltedId, A> => new Map(items.map((item) => [idOf(item), item]));

/** The item `id` names; `index` is null while the device is still loading its list. */
export const resolveSaltedId = <A>(
  id: SaltedId,
  index: ReadonlyMap<SaltedId, A> | null,
): SaltedIdResolution<A> => {
  if (index === null) return { _tag: "Loading" };
  const match = index.get(id);
  return match === undefined
    ? { _tag: "NotFound" }
    : { _tag: "Found", value: match };
};
