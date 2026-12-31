# Concepts

The words every linkstr API uses, what goes in and comes out, how delivery is judged, and what every failure means.

## Vocabulary

| Term                      | Meaning                                                                                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rumor                     | The inner, unsigned Nostr event that carries the content (a message, a reaction). Its id, `RumorId`, is the stable identity of the thing sent.                                                              |
| Gift wrap                 | The encrypted, signed envelope (kind 1059) a rumor travels in, so relays see only ciphertext and a recipient tag. A fresh wrap is generated on every publish, so `WrapId` is transport-level identity only. |
| Self copy, recipient copy | A private message has a copy for you and one for each peer.                                                                                                                                                 |
| Own echo                  | Your self copy or a send from another of your devices, surfaced as an `Own…Confirmed` fact or your own `GroupMessageReceived`. Use it for reconciliation.                                                   |
| EOSE                      | "End of stored events": the marker a relay sends once it has replayed everything it stored for your subscription. Events before it are `backfill`, events after it `live`.                                  |
| Plain event               | A signed Nostr event published as-is (profile, relay lists, mute list). Anyone can read it.                                                                                                                 |

## Drafts in, receipts out, facts back

A **draft** (`TextMessageDraft`, `ReactionDraft`, …) goes in; it is a `Schema.Class`, built with `new TextMessageDraft({ … })`. Optional `clientId` and `sentAt` are filled in when omitted; pass `clientId` when you already inserted an optimistic local row so the relay echo can be matched back.

A **receipt** (`ChatMessageReceipt`, `ReactionReceipt`, …) comes back; it is a `Schema.TaggedClass`, and every wrap receipt names the delivered rumor as `rumorId`, so you never switch on the receipt class to find the id.

**Facts** (`ChatMessageReceived`, `ReactionAdded`, …) arrive through `WrapInbox` as one tagged union, `WrapInboxEvent`. A two-copy vertical contributes a peer-authored fact and an own echo (`ChatMessageReceived` vs `OwnChatMessageConfirmed`). Dispatch on `_tag` ([inbox.md](./inbox.md)).

Not every vertical has all three shapes: payment notices are single-copy (a peer fact, no own echo); the plain verticals (profiles, relay lists, mute list) are fetched or watched rather than received through the inbox ([payment-kinds.md](./payment-kinds.md), [plain-events.md](./plain-events.md)). The [kind index](./README.md#kind-index) lists which kinds are wrapped, plain, or never published.

## Honest delivery

[Private group messages](./chat.md#private-group-messages) reports failed copies per member. A two-copy send wraps the same rumor twice, once to yourself (cross-device echo) and once to the peer, and publishes both to every write relay. The receipt carries both as `selfCopy` and `recipientCopy`. On each copy, match `acceptedBy[i]` with `acceptedInMs?.[i]`. The pool measures each relay separately, from sending the event to receiving its OK. Connection setup and previous attempts before authentication are excluded. Plain publish results carry the same timing per accepted relay. A missing or null duration means the transport or stored receipt supplied no measurement. These device-local timings never go on the wire. The two-copy sends of `Chat` and `Reactions` take an optional `{ onAccepted }`, an `Effect<void>` that runs once when the first relay accepted the recipient copy; the send itself resolves when every relay answered.

| Outcome                                     | Result                 |
| ------------------------------------------- | ---------------------- |
| ≥1 relay accepted the recipient copy        | receipt                |
| self copy accepted, recipient copy rejected | `RecipientNotReached`  |
| nothing accepted                            | `NoRelayReachable`     |
| single-copy send, nothing accepted          | `WrapNotDelivered`     |
| plain event, nothing accepted               | `NoRelayAcceptedEvent` |

"Only my self copy landed" is never reported as success. A relay accepting the copy is not the peer reading it; the peer's client still has to receive and decode it. The transport never retries a publish; when you need retries, use the [outbox](./outbox.md).

## Wire conventions

Each vertical guide has a **Wire format** section: kind, tags in order, content, delivery. These rules are shared by all of them.

- **Layering.** A private send is a rumor (unsigned, kind-specific) inside a seal (kind 13, signed by the sender) inside a gift wrap (kind 1059, signed by a throwaway key, with `["p", recipient]` as its routing tag). Seal and wrap use NIP-44 v2. The wrap's `created_at` is randomized up to two days into the past; the rumor's is the real send time.
- **Rumor id.** The NIP-01 hash of the unsigned rumor. All copies of a send carry the same rumor, so they share one id, and the outbox retries the stored rumor, so the id survives retries.
- **`p` tag order.** Bank offers tag only the recipient. Other one-to-one rumors tag the recipient first and the author second. Decoders find the peer by position relative to the reader, so the order is part of the format.
- **`["client", <ClientId>]`.** An idempotency key that exists before the rumor does and comes back on direct message echoes, so an optimistic row can be matched. It shares the tag name with NIP-89's `client` tag.
- **`["linky", <value>]`.** Inside a rumor it names a Linky-specific kind (`payment_notice`, `bank_payment_offer`, `seen_receipt`) and the decoder requires it except on bank offers. On a wrap, `["linky", "push"]` is the plaintext push marker ([push-inbox.md](./push-inbox.md)), set only on a recipient copy; it is a deliberate, minimal metadata leak.
- **Delivery order.** Set `dmRelays` to your own NIP-17 inboxes to enable recipient discovery. The peer copy goes to that peer’s signed inbox and needs an acceptance before the self copy goes to yours. A missing inbox blocks delivery except for an explicit [NUT-18 transport](./chat.md#cashu-tokens) or a [configured app service](./app-messages.md). Bank invitations, acceptances and bank details require the self copy first. Omitting `dmRelays` keeps fixed routing, with parallel writes except for operations that require sequential delivery.
- **Kind numbers.** Linky-invented rumor kinds are 24133, 24136–24139 and 24141 and Linky-invented addressable kinds start at 34133; each carries its own `["linky", <value>]` marker and a row in the [kind index](./README.md#kind-index).

## Branded primitives

Each is an effect `Schema` with a brand, so a plain `string` does not type-check where a `Pubkey` is expected.

| Type             | Shape                                         | Make one                                                                |
| ---------------- | --------------------------------------------- | ----------------------------------------------------------------------- |
| `Pubkey`         | 64 hex, on the curve                          | `parsePubkey(str)`, `decodeNpub(str)`, `derivePubkey(key)`              |
| `NostrSecretKey` | 32 bytes a public key derives from            | `decodeNsec(str)`                                                       |
| `RumorId`        | 64 hex; identity of a message                 | from receipts and facts                                                 |
| `WrapId`         | 64 hex; one signed wrap                       | from `WrapDelivery.wrapId`, push payloads                               |
| `EventId`        | 64 hex; one signed plain event                | from `PlainEventReceipt.eventId`                                        |
| `ClientId`       | non-empty trimmed string                      | `ClientId.make(localId)`                                                |
| `RelayUrl`       | `wss://` url, or loopback `ws://` (see below) | `RelayUrl.make(str)` (throws) or `Schema.decodeUnknownOption(RelayUrl)` |
| `UnixSeconds`    | positive integer                              | `UnixSeconds.make(n)`                                                   |
| `Emoji`          | trimmed, 1–32 chars                           | `Emoji.make(str)`                                                       |

`X.make(value)` validates and throws on failure; `Schema.is(X)` is a type guard; `Schema.decodeUnknownOption(X)` returns an `Option`. `Pubkey` and `NostrSecretKey` are validated cryptographically, not just by length, so revalidate stored strings with `Schema.is(Pubkey)` at the boundary rather than inside a send.

`RelayUrl` accepts `wss://` urls with a host and without credentials or fragment, plus `ws://localhost`, `ws://127.0.0.1` and `ws://[::1]` for local development. Other `ws://` hosts are rejected. The default transport still refuses a loopback `ws://` url unless it was built with `allowInsecureLocalhost: true` (`runLinkstr` config, `makeNostrTransportSimplePool(options)`, `LinkstrConfig` in React, `watchPushInbox` config). `DEFAULT_NOSTR_RELAYS` is a plain string array; filter it through `Schema.is(RelayUrl)` before handing it to a config.

## Services and layers

Capabilities enter as Effect services and the composition root supplies them:

| Service              | Provides                                                        | Layer                                             |
| -------------------- | --------------------------------------------------------------- | ------------------------------------------------- |
| `LinkstrIdentity`    | `pubkey`, `secretKey`                                           | `LinkstrIdentity.fromSecretKey(key)`              |
| `RelayPolicy`        | `readRelays`, `writeRelays`                                     | `RelayPolicy.fixed({ readRelays, writeRelays })`  |
| `NostrTransport`     | `publish`, `subscribe`, `fetch`, optional `connect` and `woken` | `NostrTransportSimplePool` or a stub              |
| `OutboxStore`        | durable job list                                                | `OutboxStore.inMemory`, `.fromStringStorage`      |
| `InboxCursorStore`   | persisted backfill cursor                                       | `InboxCursorStore.inMemory`, `.fromStringStorage` |
| `WatchCoverageStore` | what relays already replayed to the watches                     | in memory by default, `.fromStringStorage`        |
| `Inspector`          | optional diagnostics bus                                        | `Inspector.live`, `.disabled`, or none            |
| `RelayHealth`        | per-relay connection snapshot                                   | `RelayHealth.live`                                |

The default transport hands out events from `subscribe` and `fetch` without checking their id or signature. The vertical services verify every event they use; code that calls `NostrTransport` directly must verify each event itself, for example with nostr-tools' `verifyEvent`.

### Dead connections and wakeups

A network change can leave a socket half-open: it looks connected, but nothing passes. By itself the default transport notices through nostr-tools’ ping, which can take more than a minute.

The package does not watch the network. Pass `makeNostrTransportSimplePool({ subscribeWakeups })` a `SubscribeWakeups`: a function that takes `wake`, calls it whenever the app returns to the foreground or the network may have changed, and returns its unsubscribe. A wakeup sends a small question on every open connection and closes those on which nothing at all arrives in time: 20 times as long as the connection took to open, at least 35 s and at most 60 s, so a slow link can finish a large message. For 12 s after a wakeup, and after such a close, waiting retries of subscriptions and the outbox run at once, at most every 5 s each. Call `wake` as often as you like: wakeups less than 30 s after the last one taken count as one, taken when the 30 s are over.

With `subscribeWakeups` the transport also asks this question every 29 s in place of nostr-tools’ ping, which closes a slow connection that is still busy receiving after 20 s. The requests and publishes waiting on a closed connection fail like on any other disconnect, and the [outbox](./outbox.md#retry-and-ordering) and the subscriptions try again on a new one.

A transport of your own offers the same through the optional `woken`, an `Effect<void>` that completes while a wakeup is recent. An `Outbox.layer` wired by hand needs no `NostrTransport` itself, only its sends do; give it one too if wakeups should cut its retries short.

Vertical services (`Chat`, `Reactions`, `WrapInbox`, …) are `Context.Service` classes with a static `layer`. `linkstrServices(config)` assembles all of them; `runLinkstr` and the React runtime both call it ([getting-started.md](./getting-started.md#two-ways-to-run)). You only build layers by hand in tests.

You need little Effect to use the package: `yield*` a service tag inside `Effect.gen` and call a method; handle failures with `Effect.catchTags` or `Effect.result` before the Promise boundary (`Effect.runPromise` rejects with the tagged error, typed `unknown`); consume a `Stream` with `Stream.runForEach`; run anything that requires `Scope` (like `inbox.open`) inside `Effect.scoped`.

## Errors

Every failure is a `Schema.TaggedError`: match on `_tag`, persist it as-is when you need to. This is the complete set; vertical guides only say which of these they produce.

| Tag                               | Produced by                                                       | Meaning                                                                                         | What to do                                                           |
| --------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `SignerUnavailable`               | external signer wraps and private lists                           | encryption, decryption or wrap signing failed                                                   | restore access to the signer and retry                               |
| `RecipientNotReached`             | two-copy sends                                                    | your self copy landed, no relay accepted the peer's copy                                        | the peer will not see it; retry (the outbox does this for you)       |
| `InvalidBankOffer`                | `BankOffers.send`                                                 | invalid recipient, terms, deadline or missing instructions                                      | correct the draft before sending                                     |
| `InvalidGroupRecipients`          | `Chat.sendGroupMessage`                                           | recipients include yourself or a retry targets no member                                        | pass distinct peers, retry only failed copies                        |
| `NoRelayReachable`                | two-copy sends                                                    | no relay accepted either wrap (or, for sequential sends, the copy published first)              | offline or all write relays down; retry later                        |
| `WrapNotDelivered`                | single-copy sends (`PaymentNotices`, `AppMessages`)               | no relay accepted the only wrap                                                                 | retry later                                                          |
| `NoRelayAcceptedEvent`            | plain publishes including `PrivateContacts.publish`               | no write relay accepted the event; `results` lists each relay                                   | retry; the previous event stays on relays                            |
| `AllRelaysUnreachable`            | one-shot fetches (`fetchWrapEvent`, profile and relay/mute lists) | no relay answered at all; `failures` lists them                                                 | keep cached data, retry later                                        |
| `ContactSetConflict`              | private contact set updates                                       | a set is unreadable, public or too large                                                        | inspect the set before retrying                                      |
| `SomeRelaysUnanswered`            | mute-list and private contact set reads                           | some relays did not answer and the operation needs their data                                   | keep the local list, publish nothing, retry later                    |
| `NoReadRelaysConfigured`          | `WrapInbox.open`, `ProfileWatch.watch`, every fetch               | No applicable relays (inbox uses DM and read relays, mute lists use read and write relays)      | configure relays first                                               |
| `RelayUnreachable`                | `NostrTransport.subscribe` / `fetch`                              | one relay could not be reached; `detail` is the reason                                          | only seen when calling the transport directly                        |
| `NostrConnectAckNotDelivered`     | `NostrConnect.login`                                              | no relay accepted the connect ack or a reply; `results` lists each relay                        | the site is not logged in; check the connection, rescan a fresh link |
| `NostrConnectRelaysUnreachable`   | `NostrConnect.login`, `NostrConnectClient.open` and its session   | no request subscription on the link's relays opened or stayed open; `failures` lists each relay | the site is not logged in; check the connection, rescan a fresh link |
| `NostrConnectRequestRefused`      | `NostrConnect.login`                                              | the site asked to sign something the login policy forbids; `method`, `reason`                   | the site is not logged in; do not retry automatically                |
| `NostrConnectTimedOut`            | `NostrConnect.login`                                              | the site answered nothing within the login window                                               | rescan a fresh link                                                  |
| `NostrConnectSignerTimedOut`      | `NostrConnectClient` session                                      | the signer did not connect (`waitingFor: "connect"`) or reply (`"reply"`) in time               | open a fresh session and show its new link                           |
| `NostrConnectSignRefused`         | `NostrConnectClient` session                                      | the signer answered with an error, or with an event other than the template; `reason`           | show `reason`; do not retry automatically                            |
| `NostrConnectRequestNotDelivered` | `NostrConnectClient` session                                      | no relay accepted a request to the signer; `results` lists each relay                           | check the connection; open a fresh session                           |
| `LinkstrNotConfigured`            | every `@linky-fit/linkstr-react` fn atom                          | `linkstrConfigAtom` is `null` (logged out)                                                      | do not send; read from cache                                         |

The delivery errors (`RecipientNotReached`, `NoRelayReachable`, `WrapNotDelivered`) carry `rumorId`, `clientId`, `sentAt` and the `WrapDelivery` copies that were attempted. A relay answers a one-shot fetch when it sends EOSE or at least one event; one that stays silent past the EOSE timeout (5 s) or closes the subscription first counts as unanswered, so an empty result always means an answering relay holds nothing. Relays under load drop a query without EOSE or CLOSED, so a fetch or subscription still without EOSE after half the timeout sends its REQ once more on a fresh subscription and keeps whichever answers first; a relay that cannot be reached is not asked again. `NostrTransport.subscribe` sends all its filters as one REQ, because relays cap the subscriptions a connection holds open (nostr-rs-relay at 32, past which a REQ gets only a NOTICE). The profile and listings watches split an author set into filters of 50 authors and send up to ten of them per REQ, one kind per REQ. A subscription that gets no EOSE by the timeout reports one anyway through `onEose`; `onReplayed` reports only the relay's own EOSE, also when it comes later. A transport of your own that never calls `onReplayed` makes the watches read everything on every open. A one-shot fetch that reached some relays but not others succeeds with what arrived, except a mute-list fetch that found no list (`SomeRelaysUnanswered`). `OutboxJobFailed` is not an error but a result on the outbox stream ([outbox.md](./outbox.md#results)).
