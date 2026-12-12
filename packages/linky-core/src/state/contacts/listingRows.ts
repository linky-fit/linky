import type { ListingRecord } from "@linky-fit/linksync";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { keepRead } from "../platform";
import { liveAtom, liveTableAtom } from "../session/live";
import {
  hiddenListingsRepositoryAtom,
  listingsRepositoryAtom,
  peerListingsRepositoryAtom,
  pinnedListingsRepositoryAtom,
} from "../session/store";
const listingsReadAtom = liveAtom(listingsRepositoryAtom, (r) => r);
const peerListingsReadAtom = liveAtom(peerListingsRepositoryAtom, (r) => r);
export const listingRecordsAtom = keepRead(
  (get): ReadonlyArray<ListingRecord> | null =>
    Option.getOrNull(AsyncResult.value(get(listingsReadAtom))),
);
export const peerListingsStoredReadAtom = Atom.readable((get) =>
  Option.isSome(AsyncResult.value(get(peerListingsReadAtom))),
);
export const hiddenListingRecordsAtom = liveTableAtom(
  hiddenListingsRepositoryAtom,
);
export const pinnedListingRecordsAtom = liveTableAtom(
  pinnedListingsRepositoryAtom,
);
