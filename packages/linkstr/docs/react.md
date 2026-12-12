# React

`@linky-fit/linkstr-react` wraps `@linky-fit/linkstr` in Effect atoms and re-exports `@effect/atom-react` + `effect/reactivity`.

- **Config & runtime:** set `linkstrConfigAtom` (`LinkstrConfig | null`, keying stores by pubkey). Changing it rebuilds `linkstrRuntimeAtom`, tears down old pools/subscriptions, and interrupts in-flight commands (never re-running under a new key). While `null`, commands fail with `LinkstrNotConfigured`.
- **Commands:** `useLinkstrCommands()` (or `linkstrCommands(registry)` outside React) returns stable command methods resolving to `Exit`: `enqueueOutbox`, `sendPaymentNotice`, `sendSeenReceipt`, `sendLatestSeenReceipt`, `sendBankOffer`, `sendAppMessage`, `retractReaction`, `publishProfile`, `publishStatus`, `republishOwnProfile`, `fetchProfile`, `fetchProfiles`, `discoverActiveProfiles`, `searchProfiles`, `publishRelayLists`, `fetchOwnRelayLists`, `publishMuteList`, `fetchOwnMuteList`, `fetchWrapEvent`, `nostrConnectLogin`, `publishListings`, `publishAppData`, `fetchAppData`, and `run`.
- **Streams:** set handler atom + mount stream atom once per session:
  - Inbox: `wrapInboxHandlerAtom`, `wrapInboxAtom`, `wrapInboxCaughtUpAtom` (`onEvent` resolves `void` to `ack`, `"for-now"` to `ackForNow`; rejections emit `InboxEventUnconfirmed`).
  - Outbox: `useOutboxResults(handler)` (or `outboxResultsHandlerAtom` + `outboxResultsAtom`), acks only after handler resolves.
  - Watches: `watchedProfilesAtom`/`profileWatchHandlerAtom`/`profileWatchAtom`, `watchedListingsAtom`/`listingsWatchHandlerAtom`/`listingsWatchAtom`, `muteListWatchHandlerAtom`/`muteListWatchAtom`.
  - Diagnostics: `relayHealthAtom`, `inspectorHandlerAtom` + `inspectorEventsAtom` (active when `config.inspector === true`).
