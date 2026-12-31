# React

`@linky-fit/linkstr-react` is the Effect atom binding: one config atom, one runtime atom built from it, a command per direct operation, and stream atoms for the long-running feeds. It re-exports the `@effect/atom-react` surface and the `effect/reactivity` modules (`useAtomSet`, `useAtomValue`, `useAtomMount`, `AtomRegistry`, `AsyncResult`, …), so app code never depends on either itself. It is a private workspace package, not part of the npm release.

## Registry

The atoms live in the registry React reads through `RegistryContext`; without a provider that is atom-react's default registry. An app that also reads atoms outside React, such as boot code or test hooks, builds its own with `AtomRegistry.make({ scheduleTask, defaultIdleTTL: 400 })` (the default registry's settings) and wraps the tree in `RegistryContext.Provider`, so both sides share one runtime. The Linky web app does this in `main.tsx`.

## Configure

`linkstrConfigAtom` holds a `LinkstrConfig | null`. Set it when an identity is available; set it to `null` on logout. While it is null, every command resolves with a `LinkstrNotConfigured` failure. The config is `linkstrServices`'s plus `allowInsecureLocalhost`, `inspector` and `subscribeWakeups` ([concepts.md](./concepts.md#dead-connections-and-wakeups)); key the `inboxCursorStore`, `handledWrapStore` and `watchCoverageStore` storage by pubkey so switching accounts never reuses a cursor, a handled wrap or a watch's coverage.

Call `resolveDmInbox(relays)` to load both relay lists and publish only a conclusively missing inbox. Use the returned lists even when an existing inbox was found. Retry after `SomeRelaysUnanswered`.

Use the key from `identityFromNsec(nsec)` or pass a [validated external signer](./identity-and-keys.md#external-signers) as `signer`. Filter relay strings through `Schema.is(RelayUrl)` and set the config from one effect mounted near the root with `useAtomSet(linkstrConfigAtom)(config)`.

## Identity switches

`linkstrRuntimeAtom` is built from `linkstrConfigAtom`. Any config change (new key, new relay list, inspector toggled) closes the previous runtime with its relay pool and subscriptions, then starts new ones. Treat it as a full restart of linkstr; stream atoms restart with it. A command still running on the closed runtime is interrupted and resolves with an interrupted failure. This holds for every config change, including same-identity ones such as a relay edit or the inspector toggle: the command is never repeated on the new runtime, so nothing started under one key is sent under the next. Treat an interrupted `Exit` like any other failure. The runtime taps the transport with `observeTransport` and `inspectTransport` and provides `RelayHealth.live` and `Inspector.live` or `.disabled` ([diagnostics.md](./diagnostics.md)).

## Call an operation

`useLinkstrCommands()` returns the commands over the nearest atom registry; the object and its functions are stable across renders, so they are safe in hook dependency lists. Outside React, `linkstrCommands(registry)` returns the same commands. Every command resolves with an `Exit` and never rejects, so failures are typed values:

```tsx
const { sendSeenReceipt } = useLinkstrCommands();
const exit = await sendSeenReceipt(
  new SeenReceiptDraft({ to: peer, sinceSec, seenUpToSec }),
);
if (Exit.isFailure(exit)) console.warn(Cause.pretty(exit.cause)); // e.g. LinkstrNotConfigured
```

Each call runs exactly once, on the runtime that is current when the call is made; a config change later in the same synchronous pass does not move it. While that runtime is still being built, the call waits for it. Calls are independent: concurrent calls all run and each resolves with its own result. After the first command the registry keeps the runtime alive, so unmounting the calling component does not cancel a call.

| Command                                                     | Operation                                                                                    |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `enqueueOutbox`                                             | `Outbox.enqueue` (`{ op, ref }`)                                                             |
| `sendSeenReceipt`                                           | `SeenReceipts.send`                                                                          |
| `sendLatestSeenReceipt`                                     | `SeenReceipts.sendLatest`                                                                    |
| `sendGroupMessage`                                          | `Chat.sendGroupMessage` ([group text and files](./chat.md#private-group-messages))           |
| `resolvePaymentRequestRelays`                               | `Chat.resolvePaymentRequestRelays` ([NUT-18 payments](./chat.md#cashu-tokens))               |
| `sendPaymentNotice`                                         | `PaymentNotices.send`                                                                        |
| `sendBankOffer`                                             | `BankOffers.send`                                                                            |
| `publishProfile`, `publishStatus`                           | `Profiles.publishProfile`, `Profiles.publishStatus` (`onAccepted(sentAt)`)                   |
| `fetchProfile`, `fetchProfiles`                             | `Profiles.fetchProfile`, `Profiles.fetchProfiles`                                            |
| `withdrawProfileAndListings`                                | `Profiles.withdrawProfileAndListings`                                                        |
| `republishOwnProfile`                                       | `Profiles.republishOwnProfile`                                                               |
| `discoverActiveProfiles`, `searchProfiles`                  | `Profiles.discoverActiveProfiles`, `Profiles.searchProfiles` (`{ query, options? }`)         |
| `publishRelayLists`, `fetchOwnRelayLists`, `resolveDmInbox` | `RelayLists.publishRelayLists`, `RelayLists.fetchOwnRelayLists`, `RelayLists.resolveDmInbox` |
| `fetchNostrContacts`                                        | [`PrivateContacts.fetch`](./plain-events.md#private-contact-sets)                            |
| `publishPrivateContacts`                                    | [`PrivateContacts.publish`](./plain-events.md#private-contact-sets)                          |
| `publishMuteList`, `fetchOwnMuteList`                       | `MuteList.publishMuteList`, `MuteList.fetchOwnMuteList`                                      |
| `fetchMintRecommendations`                                  | [`MintRecommendations.fetch`](./plain-events.md#cashu-mint-recommendations)                  |
| `fetchWrapEvent`                                            | `WrapInbox.fetchWrapEvent` (`{ wrapId, extraRelays? }`)                                      |
| `createSignerPairing`                                       | `RemoteSigner.createPairing` (the relays for the link)                                       |
| `nostrConnectLogin`                                         | `NostrConnect.login` (a `NostrConnectRequest`)                                               |
| `sendAppMessage`                                            | `AppMessages.send(draft, onAccepted?)`                                                       |
| `publishListings`                                           | `Listings.publish`                                                                           |
| `publishAppData`, `fetchAppData`                            | `AppData.publish`, `AppData.fetch`                                                           |
| `run`                                                       | Any effect over the linkstr services, with the same guarantees                               |

One-to-one chat sends, reactions and their retractions go through `enqueueOutbox` ([outbox.md](./outbox.md)); there is no `sendText` command. Use `run` for app-specific effects that need a linkstr service, such as signing with `LinkstrIdentity` or publishing through `NostrTransport`.

## Inbox

The third argument to `onEvent` is the [relay that delivered the wrap](./inbox.md#open-the-feed). Use it to display an incoming route when available.

Register a handler, then keep `wrapInboxAtom` mounted. The inbox opens when both a runtime and a handler exist and closes when either goes away. Every new handler object reopens the relay subscriptions, so register once per identity session and reach per-render state through a ref:

```tsx
import {
  UnixSeconds,
  type InboxDelivery,
  type WrapInboxEvent,
} from "@linky-fit/linkstr";
import {
  useAtomMount,
  useAtomSet,
  wrapInboxAtom,
  wrapInboxHandlerAtom,
} from "@linky-fit/linkstr-react";
import React from "react";

/** Backfill window for a first session without a stored cursor. */
const LOOKBACK_SECONDS = 3 * 24 * 60 * 60;

export const useInboxSync = (
  onEvent: (event: WrapInboxEvent, delivery: InboxDelivery) => void,
) => {
  const latest = React.useRef(onEvent);
  React.useEffect(() => {
    latest.current = onEvent;
  });
  const setHandler = useAtomSet(wrapInboxHandlerAtom);
  useAtomMount(wrapInboxAtom);

  React.useEffect(() => {
    setHandler({
      since: UnixSeconds.make(Math.floor(Date.now() / 1000) - LOOKBACK_SECONDS),
      onEvent: (event, delivery) => latest.current(event, delivery),
    });
    return () => setHandler(null);
  }, [setHandler]);
};
```

- Run **one** sync loop per app. The feed is single-consumer; fan out inside your handler by `_tag`.
- Return the promise of what the handler stores; the event is acked when it resolves. Resolve to `"for-now"` when its effect is not stored yet: it is acked for now (`ackForNow`, [inbox.md](./inbox.md#skipping-handled-wraps-handledwrapstore)) and delivered again on a later open. A rejection leaves it unacked (`InboxEventUnconfirmed`).
- `since` only matters on a first session with an empty cursor store ([inbox.md](./inbox.md#the-cursor-and-inboxcursorstore)).
- `wrapInboxCaughtUpAtom` is true once the open inbox has caught up (`feed.caughtUp`, [inbox.md](./inbox.md#open-the-feed)): every inbox relay finished its backfill walk or was given up, and the handler's promise for every event delivered so far has resolved. A rejection keeps it false until the next open. It belongs to one open: false while no open runs, false again as soon as that open closes (unmount, handler swap, config change), and false on every new open, also one with the same handler and config, until that open catches up. Read it with `useAtomValue` to hold back work that must see the backfill first.
- The `fetchWrapEvent` command is the one-shot counterpart for notification opens.

## Outbox

`enqueueOutbox` resolves as soon as the job is stored; delivery happens in the background and reports through `useOutboxResults(handler)`, which mounts the results stream for the component's lifetime and reads the handler through a ref, so a new closure on every render is fine. A job is acked only after your `async` handler resolves; a rejection skips the ack, so the result is re-delivered on the next runtime build. Mount it once, high in the tree, and switch on `result._tag` as [outbox.md](./outbox.md#results) describes.

For manual registration, set `outboxResultsHandlerAtom` to `{ onResult }` and mount `outboxResultsAtom` once. Set the handler to `null` on cleanup; a null handler leaves results unconsumed. Use either this pair or `useOutboxResults`, with the same ack guarantees.

## Profile watch

`watchedProfilesAtom` (the pubkey set), `profileWatchHandlerAtom` (`{ onEvent, knownUpdatedAt? }`) and `profileWatchAtom` follow the inbox pattern: set the handler once (through a ref, as above), mount `profileWatchAtom`, and set `watchedProfilesAtom` whenever the set changes; that resubscribes without rebuilding the runtime. Swapping the handler object also reopens the subscriptions. `knownUpdatedAt(pubkey, kind)` returns the `updatedAt` of the profile or status you already hold, and the watch drops events no newer than it before verifying them. With it, a reopened watch asks the relays only for what is new ([plain-events.md](./plain-events.md#watching-again-watchcoveragestore)). Facts are in [plain-events.md](./plain-events.md#watching).

## Listings watch

`watchedListingsAtom`, `listingsWatchHandlerAtom` (`{ onEvent, knownUpdatedAt? }`) and `listingsWatchAtom` are the same pattern for kind 34133: set the handler once, mount `listingsWatchAtom`, set the pubkey set whenever it changes; setting an equal list changes nothing. `knownUpdatedAt(pubkey)` works as for profiles, without the kind. Facts and drop reasons are in [listings.md](./listings.md#watching); `publishListings` is the command for the author's side.

## Mute list watch

`muteListWatchHandlerAtom` (`{ onList }`) and `muteListWatchAtom` follow the inbox pattern: set the handler once per identity session, keep `muteListWatchAtom` mounted, and each list `MuteList.watchOwnMuteList` emits reaches `onList`. Swapping the handler object or the config reopens the subscriptions. When to publish after a merge is in [plain-events.md](./plain-events.md#mute-list).

## Relay health and inspector

- `relayHealthAtom`: `AsyncResult<ReadonlyMap<string, RelayHealthState>>`, keyed by plain string so UI code can look up its own relay list; read with `useAtomValue` and `AsyncResult.isSuccess`, treat a missing entry as "checking". It resets when the runtime is rebuilt.
- `inspectorHandlerAtom` + `inspectorEventsAtom`: set `{ onEvent }` and mount the atom; it streams only while `config.inspector` is true. Wrap `onEvent` in a `try` if a mapping bug must not kill the feed.

## Testing

Tests drive commands and atoms with a bare `AtomRegistry.make()` instead of rendering; helpers and an example are in [testing.md](./testing.md#linky-fitlinkstr-reacttesting).
