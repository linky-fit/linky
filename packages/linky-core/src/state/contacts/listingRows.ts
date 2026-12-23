import type { ListingRecord } from "@linky-fit/linksync";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { liveAtom } from "../session/live";
import {
  hiddenListingsRepositoryAtom,
  listingsRepositoryAtom,
  pinnedListingsRepositoryAtom,
} from "../session/store";
import { liveRowsAtom } from "./readModel";

const listingsReadAtom = liveAtom(
  listingsRepositoryAtom,
  (listings) => listings,
);

/** The user's own listings; null until the first read answers, so a screen tells loading from none. */
export const listingRecordsAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlyArray<ListingRecord> | null =>
    Option.getOrNull(AsyncResult.value(get(listingsReadAtom))),
  ),
);

export const hiddenListingRecordsAtom = liveRowsAtom(
  liveAtom(hiddenListingsRepositoryAtom, (hidden) => hidden),
);

export const pinnedListingRecordsAtom = liveRowsAtom(
  liveAtom(pinnedListingsRepositoryAtom, (pinned) => pinned),
);
