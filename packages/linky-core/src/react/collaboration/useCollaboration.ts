import * as L from "@linky-fit/linkstr";
import { useAtomValue as useV } from "@linky-fit/linkstr-react";
import { listingKey } from "@linky-fit/linksync";
import { useMemo } from "react";
import * as Aud from "../../lib/listingAudience";
import { formatListingPrice, listingOfRecord } from "../../lib/listings";
import type { MessageMentionListing } from "../../lib/messageMentions";
import { blockListAtom } from "../../state/contacts/blockList";
import * as LS from "../../state/contacts/listings";
import { currentPubkeyAtom } from "../../state/session/session";
import type { ContactRowLike } from "../../types/appTypes";
import { isDeletedContact } from "../../utils/contactName";
import * as DC from "../contacts/useDisplayContacts";
import { useDisplayAmounts, useTranslation } from "../shell";
import { useListingRecords } from "../useLinksync";
import { useHiddenListingKeys, usePinnedListingKeys } from "./useListingMarks";

interface Seller {
  readonly contact: ContactRowLike;
  readonly name: string;
  readonly pictureUrl: string | null;
}
export interface SharingContact extends Seller {
  readonly pubkey: L.Pubkey;
  readonly cash: "offer" | "want" | null;
  readonly listings: ReadonlyArray<L.Listing>;
}
export interface PeerListing {
  readonly author: L.Pubkey;
  readonly listing: L.Listing;
  readonly seller: Seller | null;
  readonly via: ReadonlyArray<Aud.ListingSource>;
}
const useSharing = () => {
  const cs = DC.useContacts();
  const ps = useV(LS.peerListingsAtom);
  const bl = useV(blockListAtom);
  const infoOf = DC.useNpubMessageContactInfo();
  const { lang } = useTranslation();
  return useMemo(() => {
    const col = new Intl.Collator(lang, DC.SORT_COLLATOR);
    const sellers = new Map<string, Seller>();
    const sh: SharingContact[] = [];
    const srcs: Aud.ListingSource[] = [];
    for (const contact of cs) {
      if (isDeletedContact(contact)) continue;
      const npub = DC.normNpub(contact.npub);
      const pubkey = npub ? L.parsePubkey(npub) : null;
      const info = pubkey && npub ? infoOf(npub) : null;
      if (!pubkey || !info) continue;
      const { displayName: name, pictureUrl } = info;
      const sel: Seller = { contact, name, pictureUrl };
      sellers.set(pubkey, sel);
      const p = bl.includes(pubkey) ? undefined : ps[pubkey];
      if (!p) continue;
      const { updatedAt, document } = p;
      const { cash, listings } = document;
      const reachesReader = LS.peerListingsReachReader(p);
      sh.push({ ...sel, pubkey, cash, listings });
      srcs.push({
        pubkey,
        name,
        pictureUrl,
        updatedAt,
        document,
        reachesReader,
      });
    }
    const byName = (a: { name: string }, b: { name: string }) =>
      col.compare(a.name, b.name);
    sh.sort(byName);
    srcs.sort(byName);
    return { sellers, sh, srcs, ps, bl };
  }, [bl, cs, infoOf, lang, ps]);
};
export const useAllPeerListings = (): ReadonlyArray<PeerListing> => {
  const { sellers, srcs, bl } = useSharing();
  const own = useV(currentPubkeyAtom);
  return useMemo(() => {
    const es = Aud.peerListingEntries(srcs, own, new Set(bl));
    return es.map((e) => ({ ...e, seller: sellers.get(e.author) ?? null }));
  }, [bl, own, sellers, srcs]);
};
export const usePeerListings = () => {
  const all = useAllPeerListings();
  const hid = useHiddenListingKeys();
  const pin = usePinnedListingKeys();
  return useMemo(
    () => Aud.partitionPeerListings(all, hid, pin),
    [all, hid, pin],
  );
};
export const useCashContacts = () => {
  const { sh } = useSharing();
  return useMemo(() => {
    const offering = sh.filter((c) => c.cash === "offer");
    const wanting = sh.filter((c) => c.cash === "want");
    return { offering, wanting };
  }, [sh]);
};
export const useMentionListings = (
  on: boolean,
): ReadonlyArray<MessageMentionListing> => {
  const own = useV(currentPubkeyAtom);
  const recs = useListingRecords();
  const { sh, ps } = useSharing();
  const hid = useHiddenListingKeys();
  return useMemo(() => {
    if (!on) return [];
    const out: Array<MessageMentionListing & { readonly at: number }> = [];
    const add = (
      at: number,
      authorName: string | null,
      author: L.Pubkey,
      listing: L.Listing,
    ) =>
      out.push({
        at,
        authorName,
        shared: new L.SharedListing({ author, listing }),
      });
    for (const r of own ? recs : []) {
      const l = listingOfRecord(r);
      if (l && own) add(r.createdAtSec, null, own, l);
    }
    for (const c of sh) {
      const at = ps[c.pubkey]?.updatedAt ?? 0;
      for (const l of [...c.listings].reverse())
        if (!hid.has(listingKey(c.pubkey, l.id))) add(at, c.name, c.pubkey, l);
    }
    out.sort((a, b) => b.at - a.at);
    return out.map(({ authorName, shared }) => ({ authorName, shared }));
  }, [hid, on, own, ps, recs, sh]);
};
export const useListingPriceText = () => {
  const { lang, t } = useTranslation();
  const { displayCurrency, fiatRates } = useDisplayAmounts();
  return (l: L.Listing) =>
    `${formatListingPrice(l, { displayCurrency, fiatRates, lang }, t)} · ${l.unit}`;
};
