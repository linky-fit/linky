# @linky-fit/linkstr

Typed Nostr messaging, profiles, listings, NIP-46 and relay services on Effect. Operations accept `Schema.Class` drafts and return `Schema.TaggedClass` receipts; inbound wraps arrive on one typed stream (`WrapInbox`). Platform-independent: no React, DOM, or built-in storage.

```bash
bun add @linky-fit/linkstr effect
```

- **Gift-wrapped (NIP-17/59):** `Chat`, `Reactions`, `SeenReceipts`, `PaymentNotices`, `BankOffers`, `AppMessages`.
- **Plain signed:** `Profiles`, `ProfileWatch`, `RelayLists`, `MuteList`, `AppData` (NIP-78), `Listings` (34133), `NostrConnect` / `NostrConnectClient` (NIP-46).
- **HTTP auth (never published):** Blossom upload auth, NIP-98 headers, push ownership proofs.
- **Machinery:** `WrapInbox`, `Outbox`, `PushInbox`, `RelayHealth`, `Inspector`, key codecs (`identity`), `runLinkstr`, `linkstrServices`.

Guides: [`docs/README.md`](./docs/README.md) ([kind index](./docs/README.md#kind-index), [concepts & errors](./docs/concepts.md)).
