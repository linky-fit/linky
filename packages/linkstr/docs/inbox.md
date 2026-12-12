# Inbox

`WrapInbox` owns the app's single kind-1059 subscription across `RelayPolicy.readRelays`, dedupes wraps, authenticates outer+seal+rumor, and routes by kind into `WrapInboxEvent` (`ChatInboxEvent | ReactionInboxEvent | PaymentNoticeInboxEvent | SeenReceiptInboxEvent | BankOfferInboxEvent | AppMessageInboxEvent | WrapDropped`).

## Open the feed

`inbox.open({ since?, resubscribeDelay? })` is a scoped Effect returning `{ events, caughtUp }`:

- Each `DeliveredInboxEvent` has `{ wrapId, delivery: "backfill" | "live", event, ack, ackForNow }`.
- Call `ack` after persisting the event (advances cursor + records wrap in `HandledWrapStore`); call `ackForNow` when deferring persistence so later opens re-deliver it.
- `caughtUp` completes once every read relay finished its paginated backfill walk (or failed 3 attempts: `InboxWalkGivenUp`) and all delivered events are confirmed.
- One-shot fetch: `inbox.fetchWrapEvent(wrapId, { extraRelays?, timeout? })`. Standalone decrypt without relays: `decodeWrapForIdentity(raw, secretKey)`.

## The cursor and `InboxCursorStore`

Backfill starts at `max(cursor - NIP59_BACKDATE_MARGIN_SECONDS, now - MAX_BACKFILL_AGE_SECONDS, 0)` (2 days margin, 30 days max). Supply `InboxCursorStore.fromStringStorage(storage, key)` keyed per pubkey.

## Skipping handled wraps (`HandledWrapStore`)

Supply `HandledWrapStore` to skip previously `ack`ed wraps before decrypting. Final crypto drops (`unwrap-failed`, `invalid-seal`, `malformed-rumor`, `sender-forged`, `forged-rumor-id`) are recorded on `ack`; codec drops and `unsupported-kind` are never recorded so newer releases can decode them.

## Drop reasons (`DropReason`)

`malformed-wrap`, `invalid-wrap`, `invalid-rumor-timestamp`, `not-addressed-to-me`, `unwrap-failed`, `invalid-seal`, `sender-forged`, `malformed-rumor`, `forged-rumor-id`, `unsupported-kind`, `invalid-reaction`, `invalid-retraction`, `invalid-message`, `invalid-image`, `invalid-edit`, `invalid-deletion`, `empty-message`, `nested-payload`, `invalid-notice`, `invalid-bank-offer`, `invalid-seen-receipt`, `invalid-app-message`.
