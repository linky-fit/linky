// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import { parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import type { ContactId, ContactRecord } from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { readKvJson } from "../utils/storage";
export const LOCAL_HIDDEN_LISTINGS_KEY = "linky.listings.hidden.v1";
export const readLocalHiddenListings = (
  kv: KeyValuePort,
): ReadonlyArray<string> =>
  readKvJson(kv, LOCAL_HIDDEN_LISTINGS_KEY, Schema.Array(Schema.String), []);
export const forgetLocalHiddenListings = (kv: KeyValuePort): void =>
  kv.removeItem(LOCAL_HIDDEN_LISTINGS_KEY);
const decIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
export const hiddenListingsToMove = (
  keys: ReadonlyArray<string>,
  contacts: ReadonlyArray<
    Pick<ContactRecord, "id" | "npub" | "hiddenListingIdsJson">
  >,
) => {
  const moves: { readonly author: Pubkey; readonly listingId: string }[] = [];
  const add = (author: Pubkey | null, listingId: string) => {
    if (author && listingId.length > 0 && listingId.length <= 1000)
      moves.push({ author, listingId });
  };
  for (const k of keys) {
    const i = k.indexOf(":");
    if (i > 0) add(parsePubkey(k.slice(0, i)), k.slice(i + 1));
  }
  const contactsToClear: ContactId[] = [];
  for (const c of contacts) {
    const npub = normalizeNpubIdentifier(c.npub ?? "");
    const author = npub ? parsePubkey(npub) : null;
    if (c.hiddenListingIdsJson === null || author === null) continue;
    contactsToClear.push(c.id);
    for (const id of Option.getOrElse(decIds(c.hiddenListingIdsJson), () => []))
      add(author, id);
  }
  return { moves, contactsToClear };
};
export type HiddenListingsMigration = ReturnType<typeof hiddenListingsToMove>;
