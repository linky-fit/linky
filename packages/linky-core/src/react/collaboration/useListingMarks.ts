import { listingKeysOf, type ListingId } from "@linky-fit/linksync";
import type { Pubkey } from "@linky-fit/linkstr";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import { useMemo } from "react";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import * as Rows from "../../state/contacts/listingRows";
import * as Store from "../../state/session/store";
import { nowSeconds } from "../../utils/time";
import { useListingsRepository } from "../useLinksync";

const LOGS = {
  h1: ["listings.hidden", "Hid someone's listing"],
  h0: ["listings.shown", "Showed someone's listing again"],
  p1: ["listings.pinned", "Pinned someone's listing to the top"],
  p0: ["listings.unpinned", "Unpinned someone's listing"],
} as const;
const useKeys = (r: Parameters<typeof listingKeysOf>[0]) =>
  useMemo(() => listingKeysOf(r), [r]);
export const useHiddenListingKeys = (): ReadonlySet<string> =>
  useKeys(useAtomValue(Rows.hiddenListingRecordsAtom));
export const usePinnedListingKeys = (): ReadonlySet<string> =>
  useKeys(useAtomValue(Rows.pinnedListingRecordsAtom));
const useSetMark = (hid: boolean) => {
  const h = useAtomSuspense(Store.hiddenListingsRepositoryAtom).value;
  const p = useAtomSuspense(Store.pinnedListingsRepositoryAtom).value;
  return async (author: Pubkey, listingId: string, on: boolean) => {
    const main = hid
      ? h.setHidden(author, listingId, on)
      : p.setPinned(author, listingId, on);
    const clr = hid
      ? p.setPinned(author, listingId, false)
      : h.setHidden(author, listingId, false);
    const r = await runWrite(Effect.andThen(on ? clr : Effect.void, main));
    if (r.ok) {
      const [tag, summary] = LOGS[`${hid ? "h" : "p"}${on ? "1" : "0"}`];
      reportAppLog({ tag, summary, payload: { author, listingId } });
    }
    return r;
  };
};
export const useSetListingHidden = () => useSetMark(true);
export const useSetListingPinned = () => useSetMark(false);
export const useSetListingPaused = () => {
  const repo = useListingsRepository();
  return async (listingId: ListingId, paused: boolean) => {
    const up = { pausedAtSec: paused ? nowSeconds() : null };
    const r = await runWrite(repo.update(listingId, up));
    if (r.ok) {
      const tag = paused ? "listings.paused" : "listings.resumed";
      const summary = paused ? "Paused a listing" : "Resumed a listing";
      reportAppLog({ tag, summary, payload: { listingId } });
    }
    return r;
  };
};
