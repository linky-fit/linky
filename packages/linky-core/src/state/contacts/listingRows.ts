import type { ListingRecord } from "@linky-fit/linksync";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { liveAtom } from "../session/live";
import {
  hiddenListingsRepositoryAtom,
  listingsRepositoryAtom,
  peerListingsRepositoryAtom,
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

const peerListingsReadAtom = liveAtom(
  peerListingsRepositoryAtom,
  (peerListings) => peerListings,
);

/** Whether the contacts' stored documents were read once, which seeds what `peerListingsAtom` shows before the relays answer. */
export const peerListingsStoredReadAtom = Atom.readable((get) =>
  Option.isSome(AsyncResult.value(get(peerListingsReadAtom))),
);

export const hiddenListingRecordsAtom = liveRowsAtom(
  liveAtom(hiddenListingsRepositoryAtom, (hidden) => hidden),
);

export const pinnedListingRecordsAtom = liveRowsAtom(
  liveAtom(pinnedListingsRepositoryAtom, (pinned) => pinned),
);
