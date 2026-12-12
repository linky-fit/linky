# Concepts

## Drafts, receipts, facts & delivery

- Operations take `Schema.Class` drafts (optional `clientId`/`sentAt` auto-filled) and return `Schema.TaggedClass` receipts (`rumorId` on all wrap receipts; `eventId` on plain receipts).
- Two-copy private sends wrap one rumor to self (`selfCopy`) and peer (`recipientCopy`); success requires ≥1 relay accepting `recipientCopy`. Sequential orders (`recipientFirst` for tokens/offers/optional seen receipts; `selfFirst` for `bank_details_sent`) abort before publishing the second copy if the first fails.
- `NostrTransport.publish` never retries; retries live in `Outbox`. Default transport (`NostrTransportSimplePool`) skips signature verification on `subscribe`/`fetch`—vertical services verify events; direct callers must verify too.

## Wire conventions

- NIP-59 layering: unsigned rumor (real `created_at`, NIP-01 hash as `RumorId`) -> kind 13 seal (sender-signed, NIP-44) -> kind 1059 wrap (ephemeral key, backdated ≤2d, `["p", recipient]`, optional `["linky", "push"]` on recipient copy).
- Directed rumors list `["p", to]` then `["p", author]`, `["client", clientId]`, and `["linky", <value>]` for Linky kinds (24133–24139; 24134 retired; addressable ≥34133).

## Branded primitives

`Pubkey` (64-hex on secp256k1), `NostrSecretKey` (32-byte scalar), `RumorId`, `WrapId`, `EventId`, `ClientId`, `RelayUrl` (`wss://`, or loopback `ws://` with `allowInsecureLocalhost: true`), `UnixSeconds` (int > 0), `Emoji`. Validate untrusted input with `Schema.is(X)` or `Schema.decodeUnknownOption(X)`.

## Errors

All failures are `Schema.TaggedError`:

| Tag                               | Produced by                                         | Recovery                                     |
| --------------------------------- | --------------------------------------------------- | -------------------------------------------- |
| `RecipientNotReached`             | two-copy sends (self landed, peer did not)          | retry (outbox handles it)                    |
| `NoRelayReachable`                | two-copy sends (nothing accepted)                   | retry later                                  |
| `WrapNotDelivered`                | single-copy sends (`PaymentNotices`, `AppMessages`) | retry later                                  |
| `NoRelayAcceptedEvent`            | plain publishes                                     | retry; prior event stays on relays           |
| `AllRelaysUnreachable`            | one-shot fetches                                    | keep cached data, retry later                |
| `SomeRelaysUnanswered`            | `MuteList.fetchOwnMuteList` (none found)            | keep local list, do not publish, retry later |
| `NoReadRelaysConfigured`          | inbox/watches/fetches with empty relays             | configure relays first                       |
| `RelayUnreachable`                | `NostrTransport.subscribe` / `fetch`                | direct transport callers only                |
| `NostrConnectAckNotDelivered`     | `NostrConnect.login`                                | check connection, rescan fresh link          |
| `NostrConnectRelaysUnreachable`   | `NostrConnect` / `NostrConnectClient`               | check connection, rescan fresh link          |
| `NostrConnectRequestRefused`      | `NostrConnect.login` (policy refused)               | do not auto-retry                            |
| `NostrConnectTimedOut`            | `NostrConnect.login`                                | rescan fresh link                            |
| `NostrConnectSignerTimedOut`      | `NostrConnectClient` session                        | open fresh session                           |
| `NostrConnectSignRefused`         | `NostrConnectClient` session                        | surface `reason`, do not auto-retry          |
| `NostrConnectRequestNotDelivered` | `NostrConnectClient` session                        | check connection, open fresh session         |
| `LinkstrNotConfigured`            | `@linky-fit/linkstr-react` commands                 | configure `linkstrConfigAtom`                |
