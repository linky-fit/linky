# Plain events

Four verticals publish plain signed events, not gift wraps: anyone can read them, they replace the previous event of their kind (and, for app data, `d` tag) on relays, and they are fetched or watched rather than received through the inbox. Every publish signs with the configured identity, goes to every write relay concurrently, and returns a `PlainEventReceipt` with one `RelayPublishResult` per relay. Errors are in [the shared table](./concepts.md#errors).

## Profiles and status

`Profiles` publishes and fetches kind 0 metadata (name, picture, lightning address, …) and kind 30315 status in the `d=general` slot. `ProfileWatch` is the long-lived subscription for a set of pubkeys. Use `Profiles` for one-shot needs (an onboarding publish, contact search, previews) and `ProfileWatch` for everything on screen.

```ts
import { Effect } from "effect";
import {
  ProfileMetadata,
  Profiles,
  StatusDraft,
  type Pubkey,
} from "@linky-fit/linkstr";

const publishThenFetch = (peer: Pubkey) =>
  Effect.gen(function* () {
    const profiles = yield* Profiles;
    yield* profiles.publishProfile(
      new ProfileMetadata({ name: "dave", lud16: "dave@example.com" }),
    );
    yield* profiles.publishStatus(new StatusDraft({ content: "gm" }));
    return yield* profiles.fetchProfile(peer);
  });
```

The result is a `ProfileFetchResult`: `result.profile?.metadata.displayName`, `result.status?.content`, each `null` when the peer has none. Status content is opaque to linkstr; an empty string clears it.

Both publishes resolve once every write relay answered or timed out, so one dead relay holds them for seconds. `publishProfile(metadata, onAccepted?)` and `publishStatus(draft, onAccepted?)` call the optional callback once with the signed event’s `sentAt` timestamp as soon as the first relay accepts. Use that time for local caches. Later rejections cannot undo that acceptance. A runtime change can still interrupt outstanding sends. Keep the callback synchronous and nonthrowing. The publish goes on to the other relays for as long as the runtime lives, so before a reload or a runtime of its own ends, wait for the result instead.

Within one service instance, each profile or status gets a strictly newer timestamp than its previous event of the same kind. Rapid successive edits can put a timestamp ahead of the clock.

`publishProfile` reaches only the write relays configured at the time. After the relay set changes, `republishOwnProfile()` finds the newest own kind 0 on any read or write relay and publishes that signed event, unchanged, to every write relay that answered without it or with an older one. It returns one `RelayPublishResult` per relay it published to, an empty list when nothing was missing, and never fails: a relay that does not answer is neither a source nor a target.

### Withdrawing a profile and listings

After confirming the identity and stopping its publishers, call `Profiles.withdrawProfileAndListings()`. It checks the configured write relays for signed events of that identity, then sends a [NIP-09](https://github.com/nostr-protocol/nips/blob/master/09.md) request for the profile, the [listings document](./listings.md) and any extra chunks it found, with their known event IDs. It also publishes newer empty replacements so readers can drop cached data even on relays that ignore kind 5. Status, relay lists and messages are untouched.

Every publish runs independently. Inspect each returned receipt and its per-relay results. Retry the whole call if needed. Acceptance cannot guarantee erasure. Offline relays, caches and copies held by recipients can retain content, and another client with the key can publish again.

### Wire format

| Event   | Kind  | Tags                                                     | Content                                                                                                                        |
| ------- | ----- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| profile | 0     | none                                                     | JSON `name`, `display_name`, `picture`, `lud16`, `lud06`, `nip05`, `about` and every `extraFields` entry; empty fields omitted |
| status  | 30315 | `["d", "general"]`, `["expiration", expiresAt]` when set | opaque string; empty clears                                                                                                    |

Decoding kind 0 is tolerant: non-string values of the modeled fields are dropped, `displayName` accepted when `display_name` is absent, and `picture` falls back to a legacy `image`. Every other field (`website`, `banner`, `bot`, custom keys) lands raw in `extraFields`, which encoding writes back. To change a profile without dropping fields another app set, build the next `ProfileMetadata` from the decoded one (`new ProfileMetadata({ ...previous, name: "dave" })`) rather than from scratch. A status whose `d` tag is not `general`, or whose expiration has passed, is dropped.

### Fetching

`fetchProfile(pubkey)` and `fetchProfiles(pubkeys)` return the newest kind 0 and `d=general` status per pubkey, expired statuses excluded, as the same `ProfileUpdated` / `StatusUpdated` facts the watch emits. From `fetchProfile`, a `null` profile means at least one relay answered the kind 0 query and none holds one; when no relay answers it, including relays that accept the connection but never send EOSE, `fetchProfile` fails with `AllRelaysUnreachable` ([concepts.md](./concepts.md#errors)), even if statuses arrived. `fetchProfile(pubkey, { requireStatusAnswer: true })` also fails that way when no relay answers the status query, for a caller that must not mistake an unanswered status for none. `fetchProfiles` succeeds as long as any of its queries was answered. Fetches and the watch request kind 0 and kind 30315 in separate filters, so a relay that rejects one kind still serves the other. `discoverActiveProfiles(options?)` scans recent activity (kinds 0, 1, 6, 7, 9735 and 30315 within 45 days, 64 authors, unless overridden) and returns the authors' metadata. `searchProfiles(query, options?)` sends a NIP-50 `search` filter to `searchRelays` (the read relays when none are given) and streams ranked hits through `onHits` each time a relay answers, until `deadline` cuts off the slow tail; the returned value is the final ranking.

### Watching

`ProfileWatch.watch(pubkeys, options?)` returns a scoped `Stream<ProfileWatchEvent>` of `ProfileUpdated` and `StatusUpdated` facts; closing the scope tears down the relay subscriptions. Newest wins per `(pubkey, kind)` within the session (and against `options.knownUpdatedAt` when supplied, skipping verification for already-cached events); older or expired events are dropped and only visible to the inspector as `ProfileEventDropped` ([diagnostics.md](./diagnostics.md)).

```ts
import { Effect, Stream } from "effect";
import { ProfileWatch, type Pubkey } from "@linky-fit/linkstr";

const watchNames = (pubkeys: ReadonlyArray<Pubkey>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const watch = yield* ProfileWatch;
      const facts = yield* watch.watch(pubkeys);
      yield* Stream.runForEach(facts, (event) =>
        Effect.sync(() => {
          if (event._tag === "ProfileUpdated")
            console.log(event.pubkey, event.metadata.name, event.updatedAt);
        }),
      );
    }),
  );
```

Linkstr stores no profile. The watch is newest-wins per session, not per device, so your cache must do its own `updatedAt` comparison. To watch a different set, close the scope and call `watch` again; the React atoms do this for you ([react.md](./react.md#profile-watch)).

### Watching again: `WatchCoverageStore`

`ProfileWatch.watch` and [`Listings.watch`](./listings.md#watching) read every author's stored events once. After that, each relay is asked only for events dated since its last complete replay, less 24 hours, so reopening a watch costs almost nothing when nothing changed. A relay still gets the whole history asked:

- for an author it has not replayed yet, or who was missing from a watched set since;
- for an author of whom `knownUpdatedAt` returns nothing, or less than was held when the replay was recorded, for example because they published nothing yet, your cache was cleared or a write to it was lost;
- for every author, once 24 hours have passed since it last replayed whole histories.

So your cache must keep what the watch emits and `knownUpdatedAt` must read it. A watch without `knownUpdatedAt` asks again in full for every author it ever emitted an event of.

A replay counts only when the relay itself sent EOSE and your stream consumer has taken every event before it, so consume the stream even when you only need the newest state. An event that reaches a relay more than 24 hours after its `created_at`, or whose author's clock is that far behind, arrives with the next read of whole histories: at most 24 hours later while the watch is open, otherwise when it next opens.

`WatchCoverageStore` keeps the record. By default it lives in memory for as long as the runtime. To keep it across restarts, supply `WatchCoverageStore.fromStringStorage(localStorage, "myapp.watch_coverage.<pubkey>.")` as `watchCoverageStore` in `runLinkstr`, `linkstrServices` or `LinkstrConfig`; the event kind is appended to the prefix. Key it by pubkey, since what a listings document says depends on the reader. It holds pubkeys and dates, about 80 bytes per author and kind, and losing it costs one read of everything.

### Errors

`NoRelayAcceptedEvent` (publish), `AllRelaysUnreachable` (fetch, search, discover), `NoReadRelaysConfigured` (fetch or watch with no read relays).

## Relay lists

`RelayLists` publishes where you can be reached: the NIP-65 relay list (kind 10002) and the NIP-17 DM inbox relay list (kind 10050), through `publishRelayLists` as one operation with one receipt per event, and fetches your own current lists so a new device can adopt them.

```ts
import { Effect, Schema } from "effect";
import {
  DEFAULT_NOSTR_RELAYS,
  RelayListEntry,
  RelayLists,
  RelayListsDraft,
  RelayUrl,
} from "@linky-fit/linkstr";

const relays = DEFAULT_NOSTR_RELAYS.filter(Schema.is(RelayUrl));

const publishThenFetch = Effect.gen(function* () {
  const relayLists = yield* RelayLists;
  yield* relayLists.publishRelayLists(
    new RelayListsDraft({
      relays: relays.map(
        (relay) => new RelayListEntry({ relay, marker: null }),
      ),
      dmRelays: relays,
    }),
  );
  return yield* relayLists.fetchOwnRelayLists();
});
```

Both publishes always run to completion; if either was accepted by no relay the operation fails with that event's `NoRelayAcceptedEvent`, and the other may still have landed.

`fetchOwnRelayLists()` queries configured read and write relays and checks up to four additional advertised write relays for the inbox and returns `FetchedRelayLists`; a `null` list means no event of that kind was found anywhere. Pass `{ generalOnly: true }` to fetch only the signed NIP-65 list and skip inbox discovery. The DM fields then stay null. There is no watch: relay lists are read on demand. Apply kind 10002 read and write markers separately from the kind 10050 DM inbox and compare each timestamp with its own cached value. Call `resolveDmInbox(relays)` to load both lists and announce the supplied inbox only when all queried relays answered and none returned an inbox. Use the returned lists to configure subscriptions. If some relays did not answer and no inbox was found, `resolveDmInbox` fails with `SomeRelaysUnanswered`. Retry after the relays recover. Dedicated service accounts can call `ensureDmInbox(relays)` for a best-effort announcement even when only some relays answer. It returns whether it published.

`fetchPeerPreferences(pubkey, hints?)` looks up signed kinds 10002, 10050 and 10019 on read relays and up to four discovery hints, then follows up to four new write relays. Each round waits up to two seconds. A runtime shares concurrent lookups, caches a resolved inbox for five minutes and retries missing inboxes after ten seconds. An empty inbox blocks ordinary messages and unsolicited tokens. Ask the peer to publish an inbox. For a [NUT-18 payment](./chat.md#cashu-tokens), check the request’s transport with `Chat.resolvePaymentRequestRelays`. A null sat mint list means unknown preferences. An empty list offers no sat mint. Only use these as preferences for unsolicited payments. An explicit Cashu request supplies its own terms.

### Wire format

Two plain replaceable events with empty content: kind 10002 (NIP-65) with one `["r", url]` per relay, or `["r", url, "read" | "write"]` for a one-directional entry, and kind 10050 (NIP-17) with one `["relay", url]` per inbox relay. Decoding drops entries that are not relay urls and turns an unknown marker into `null`.

### Errors

`NoRelayAcceptedEvent` (publish; inspect `kind` and `results`), `AllRelaysUnreachable` (fetch), `SomeRelaysUnanswered` (inbox discovery), `NoReadRelaysConfigured`.

## Private contact sets

Call `PrivateContacts.fetch()` when the user wants to pick contacts. It looks up the signing identity on configured read and write relays and up to four additional write relays advertised by that identity via NIP-65. It combines public NIP-02 follows with public and decryptable private members of NIP-51 follow sets, including older NIP-04 lists when using a local key. It verifies signatures, uses the newest version per address, skips legacy mute lists, deduplicates keys and omits the author. A missing or unreadable list can make the result incomplete. Show suggestions for confirmation and apply local blocks before offering them. A follow does not imply trust.

Call `PrivateContacts.publish(pubkeys, shouldRemove)` with active keys and a predicate identifying previous members to remove. Without the predicate, publication only adds members. Wait for the contact store and block list to settle first. The publisher reads existing sets, keeps members added by other clients and their metadata, removes matching keys and appends missing active keys. An active key wins over a simultaneous removal. To withdraw the entire address book, call `PrivateContacts.withdraw()`. It empties only the publisher’s sets, even if another client added public members or changed the encryption. It creates nothing when there are none. Neither operation changes public follows or other sets.

An external signer needs permission to sign kind 30000 and encrypt and decrypt NIP-44 to itself. It sees the plaintext. If the signer refuses a read, imported lists can be incomplete and an affected managed set cannot be updated. Restore signer access before retrying. Encryption failure returns `SignerUnavailable`. A rejected signing callback fails the operation as a defect.

### Wire format

Each set is an addressable NIP-51 kind 30000 event with an opaque, stable `d` identifier and a `title` of Contacts. Large books use additional sets titled Contacts 2, Contacts 3 and so on. The publisher puts up to 500 new members per set. It encrypts the JSON array of `["p", "<hex pubkey>"]` tags to the author with NIP-44 v2. Relays see the author, titles, identifiers, times and padded sizes. The identifier derives from the public key so both signing methods address the same set. Observers who know the derivation can recognize these sets. To discover private sets, query kind 30000 by author without a `#d` restriction. No identifier is reserved for an address book.

### Errors

Retry after `AllRelaysUnreachable` or `SomeRelaysUnanswered`. On `NoRelayAcceptedEvent`, retry the update because some sets may already have arrived. Each published set must reach at least one write relay. Concurrent writers or offline relays can leave conflicting or stale copies. On `ContactSetConflict`, inspect the affected list in the client that edited it before trying again. Normal publication waits for all configured relays to answer before merging. It refuses to rewrite an unreadable private list, a list with public members or a private payload larger than 40 KiB.

## Mute list

`MuteList.publishMuteList(pubkeys, { changes, replaces })` publishes your NIP-51 mute list: a kind 10000 event with one public `p` tag per blocked pubkey by default, replacing the previous list on relays. There is no draft class; pass the complete list every time, since the newest event is the list. Publish whenever the local block list changes so other clients on the same key honour it.

Set `private: true` to put the `p` tags inside the content encrypted to yourself. Fetch and watch read both forms. Only clients that read private tags can follow private blocks. Replacing a public list cannot recall copies already seen.

`changes` are `MuteListChange`s, one per pubkey you blocked or unblocked, with the time of the change. They go into the list's content, NIP-44 encrypted to yourself, so an unblock is not published in the clear. A replaceable event has no merge, so with them each device can merge a list another device published concurrently: per pubkey, the later change wins. `replaces` is the `createdAt` of the newest list you know; the event is dated at least a second after it, because of two lists from the same second a relay keeps the one with the lower id.

With an external signer, a refused private mute list read fails with `SignerUnavailable`. Restore access before merging or publishing. The watch skips that update and continues listening.

`fetchOwnMuteList()` asks every read and write relay for your kind 10000 and returns the newest as a `FetchedMuteList`, or `null` when every relay answered and none holds one. Its `changes` are the timed changes it carries, empty when its content is missing or another client encrypted it. When no answering relay holds a list but some relay did not answer, it fails with `SomeRelaysUnanswered`, since the silent relay may hold the only list. Each relay gets 4 s, so a silent relay delays the result by that much at most. Fetch at startup so a new device learns who you blocked elsewhere, and again right before a publish, so the publish does not drop what another device added.

`watchOwnMuteList(options?)` keeps a running session current: a scoped `Stream<FetchedMuteList>` over the same read and write relays, decoded as `fetchOwnMuteList` decodes, stored lists first and then live ones, resubscribing with backoff from `resubscribeDelay` (5 s by default). It emits only lists newer than the last one it emitted, so a lagging relay's older list never follows a newer one; the first list it emits may still be older than one you fetched. Your own publishes come back through it as well. Merge each list as you merge a fetched one, and publish only when the merged list differs from the newest list a fresh fetch returns: your own list echoing back then publishes nothing, and neither does an older list. Closing the scope ends the subscriptions.

In React, call the `publishMuteList` command with the complete pubkey list and its options whenever the list changes; it returns the same `PlainEventReceipt`, whose `sentAt` is the published list's `createdAt`. The `fetchOwnMuteList` command runs `fetchOwnMuteList`. For the watch, set `muteListWatchHandlerAtom` to `{ onList }` and keep `muteListWatchAtom` mounted ([react.md](./react.md#mute-list-watch)).

```ts
import { Effect } from "effect";
import { MuteList, type Pubkey } from "@linky-fit/linkstr";

const publishBlocked = (blocked: ReadonlyArray<Pubkey>) =>
  Effect.flatMap(MuteList, (muteList) => muteList.publishMuteList(blocked));
```

Publishing does not block anyone by itself. Muting is enforced on receive by you: `WrapInbox` still delivers wraps from muted senders, so drop events whose `from` is on your block list in the inbox handler (and check `to` on `Own…Confirmed` facts if you hide a whole conversation).

### Wire format

Kind 10000, plain and replaceable: one `["p", pubkey]` per muted contact, readable by anyone. The content is empty without `changes`; with them it is a NIP-44 payload encrypted to your own key, holding a JSON array of `["muted" | "unmuted", pubkey, at]` entries (`at` in seconds, as a string). Decoding keeps the `p` values that are valid pubkeys, once each, and the content entries it can decrypt and validate, and ignores other tags and content another client wrote.

### Errors

`NoRelayAcceptedEvent` (publish); the local block still applies, republish later. `AllRelaysUnreachable`, `SomeRelaysUnanswered` and `NoReadRelaysConfigured` (fetch); keep the local list and do not publish, since a publish replaces a list you have not seen. `NoReadRelaysConfigured` (watch) when there are no read or write relays.

## App data (NIP-78)

`AppData` publishes and reads kind 30078 events: one addressable slot per author and `d` tag (`AppDataIdentifier`), holding whatever public state your app defines. A publish replaces your previous event in that slot. Use it for state others look up by author or tag; for private messages use [app messages](./app-messages.md).

```ts
import { Effect, Stream } from "effect";
import {
  AppData,
  AppDataDraft,
  AppDataIdentifier,
  AppDataQuery,
  type Pubkey,
} from "@linky-fit/linkstr";

const slot = AppDataIdentifier.make("myapp:device");

const announce = (employee: Pubkey, attestation: string) =>
  Effect.flatMap(AppData, (appData) =>
    appData.publish(
      new AppDataDraft({
        identifier: slot,
        tags: [["p", employee]],
        content: attestation,
      }),
    ),
  );

// Scoped: the subscriptions close with the scope.
const watchEmployees = (employees: ReadonlyArray<Pubkey>) =>
  Effect.gen(function* () {
    const appData = yield* AppData;
    const events = yield* appData.watch(
      new AppDataQuery({ identifiers: [slot], taggedPubkeys: [...employees] }),
    );
    yield* Stream.runForEach(events, (event) =>
      Effect.log(event.author, event.content),
    );
  });
```

Within one runtime, publications to the same slot are serialized and dated after the previous successful publication, so saves in the same second replace one another reliably; publications to different slots do not wait for each other.

`AppDataQuery` narrows by `authors`, `identifiers` (`#d`), `taggedPubkeys` (`#p`) and `since`; every given field must match. `fetch(query)` asks every read relay once (5 s each) and returns the newest event per author and `d` tag, newest first. `watch(query)` is a scoped stream over every read relay, stored events first, then live ones, resubscribing with backoff; per slot it only emits versions newer than one it already emitted. Both verify each event's signature and drop events the query did not ask for, whatever a relay sends. An `AppDataEvent` carries the decoded fields and the signed `event` itself, for embedding or re-verifying elsewhere.

In React, the `publishAppData` and `fetchAppData` commands run `publish` and `fetch`.

### Wire format

Kind 30078, plain and addressable: `["d", identifier]` first, then the draft's `tags` in order (a draft cannot carry a second `d` tag), and the draft's `content`. Anyone can read it.

### Errors

`NoRelayAcceptedEvent` (publish), `AllRelaysUnreachable` (fetch), `NoReadRelaysConfigured` (fetch, watch).

## Cashu mint recommendations

Call `(yield* MintRecommendations).fetch()` from an Effect generator or `useLinkstrCommands().fetchMintRecommendations()` in React. Each configured read relay gets the same bounded request for recent NIP-87 kind 38000 events tagged for Cashu (38172). When a review has no direct URL and references a Cashu mint announcement, only relays that answered get one additional query for kind 38172. It requests up to 300 announcements per relay from up to 50 distinct signers referenced by the newest reviews. A reference can fall outside this sample. The announcement must be signed by the referenced author and its identifier must match both the reference and the review. The reader ignores relay hints, matches addresses locally and sends no mint URLs. If the announcement query fails on every relay, the reader returns the direct reviews it has or raises `AllRelaysUnreachable` when none have a URL.

Results are signed, unexpired recommendations, newest first, with one entry per author and addressable identifier. A leading score like `[4/5]` is optional. Match the exact issuer URL locally and count at most the newest recommendation from each author for that issuer. Keys can belong to the same person. Ratings are opinions and grant no permission to use a mint.

An empty list means no matching reviews were found on the responding relays. If none answer, handle `AllRelaysUnreachable` by offering a retry. For `NoReadRelaysConfigured`, configure a read relay first. The result is a sample, and can differ between relays.
