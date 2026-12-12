# Listings

`Listings` publishes and watches kind 34133 addressable documents readable only by chosen `recipients`, with optional per-`ListingsAudience` parts and `SharedListing` chat message helpers (`sharedListingMessageText`, `parseSharedListingMessage`, `listingPriceKind`, `isEmptyListingsDocument`).

## Wire format

Kind 34133, `["d", "listings"]` (or `"listings:<chunk>"` with `["chunks", N]` when split under `LISTINGS_MAX_EVENT_BYTES`), `["linky", "listings"]`, `["part", encryptedListings]` per audience, and `["slot", slotId, encryptedContentKey, encryptedPartKeys?]` per recipient (fresh random 32-byte key per publish; `slotId = listingsSlotId(conversationKey)`; `passedOn` trimmed last-first if over budget).

## Watching

`Listings.watch(pubkeys, { resubscribeDelay?, knownUpdatedAt? })` streams `ListingsUpdated` (`reachesReader: false` with `emptyListingsDocument` when the reader has no slot in their chunk). Drops (`ListingsDropReason`: `malformed-event`, `invalid-signature`, `unwatched-author`, `unsupported-kind`, `other-d-tag`, `malformed-chunk`, `other-chunk`, `undecryptable`, `malformed-document`, `stale`) emit to inspector as `ListingsEventDropped`.
