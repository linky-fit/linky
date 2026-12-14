# Seen receipts

`SeenReceipts` tells a peer how far you have read their messages. A receipt is a kind 24136 rumor tagged `["linky", "seen_receipt"]`, gift-wrapped (kind 1059) to the peer and to yourself. It carries a **window cursor**, not per-message state: "I have seen your messages in `(sinceSec, seenUpToSec]`". Send one whenever the read cursor of an open conversation advances.

## Quick example

```ts
import { Effect } from "effect";
import {
  SeenReceiptDraft,
  SeenReceipts,
  UnixSeconds,
  runLinkstr,
  type NostrSecretKey,
  type Pubkey,
  type RelayUrl,
} from "@linky-fit/linkstr";

const reportSeen = (
  secretKey: NostrSecretKey,
  relays: ReadonlyArray<RelayUrl>,
  peer: Pubkey,
  receiptsEnabledAtSec: number,
  newestSeenMessageSec: number,
) =>
  runLinkstr(
    { secretKey, readRelays: relays, writeRelays: relays },
    Effect.flatMap(SeenReceipts, (receipts) =>
      receipts.send(
        new SeenReceiptDraft({
          to: peer,
          sinceSec: UnixSeconds.make(receiptsEnabledAtSec),
          seenUpToSec: UnixSeconds.make(newestSeenMessageSec),
        }),
      ),
    ),
  );
```

In React use the `sendSeenReceipt` command ([react.md](./react.md)). When a send fails, roll your local "sent up to" value back; the next trigger resends a superseding receipt.

## The cursor model

- `seenUpToSec` is the newest `sentAt` you have seen from this peer. It travels as the rumor content.
- `sinceSec` is the exclusive lower bound, sent as the `since` tag. Use the time receipts were enabled or a later gap in what you have seen. Messages older than it stay unmarked on the peer's side, so turning the feature on never retroactively marks history as read.
- The codec rejects `sinceSec >= seenUpToSec` on both ends.
- A newer receipt can leave a gap. Merge overlapping windows and keep disjoint windows separate to retain older check marks. Keep an "already reported up to" value per peer and only send when the cursor advances or the latest window widens; seed that value from `OwnSeenReceiptConfirmed` so a second device or a fresh session does not resend what the peer already has.

## Sending

`send(draft)` is direct only, and silent by design: not an outbox operation, because a retried receipt would republish a cursor that a later receipt already superseded, and a lost send self-heals on the next trigger. No `["linky", "push"]` marker on either wrap, so a receipt never produces a notification.

By default both copies publish in parallel, so a relay may accept your self copy and reject the peer's: an `OwnSeenReceiptConfirmed` then reports a receipt the peer never got. Set `recipientFirst: true` on the draft when you seed "already reported up to" from echoes: the self copy is then published only after a relay accepted the peer's copy, so any echo, on any of your devices and after any restart, proves the peer's copy landed. It costs one more round trip before the self copy goes out, and a peer copy no relay accepts fails with `NoRelayReachable`, with no self copy published.

Use `sendLatest(draftNow)` (React: `sendLatestSeenReceipt`) when the position can change while connecting. With inbox discovery, it calls `draftNow` to identify the peer, resolves the peer’s inbox and connects there. Fixed routing connects to the configured write relays. It then asks for the current draft right before publication. Keep the callback free of side effects and return `null` if the conversation is no longer visible. A cancelled draft, a changed peer or a failed connection returns `null` without publishing. Transports without `connect` skip the connection step.

## Wire format

Two gift wraps, self and peer, in parallel or peer first, never push-marked ([wire conventions](./concepts.md#wire-conventions)).

Kind 24136. Tags, in order: `p` to, `p` author, `client`, `["linky", "seen_receipt"]`, `["since", sinceSec]`. Content: `seenUpToSec` as a decimal string. Both numbers must be positive integers of at most eleven digits with `since` below the content.

## Receiving

`SeenReceiptReceived` means `from` has seen your messages in `(sinceSec, seenUpToSec]`; `OwnSeenReceiptConfirmed` is your own receipt echoed, with `to` naming the peer it was sent to.

Apply `SeenReceiptReceived` monotonically (never move the cursor back, but accept a wider window at the same cursor) and treat `seenUpToSec` as untrusted input: clamp it to shortly after "now" so a far-future cursor cannot mark everything seen forever. Record `OwnSeenReceiptConfirmed.seenUpToSec` as "already reported up to" for `to`.

Drop reasons this codec adds ([the full table](./inbox.md#authentication-and-drop-reasons)): `invalid-seen-receipt` (missing `linky` tag, unparsable seconds, `since >= seenUpTo`, or own copy without a peer `p` tag) and `not-addressed-to-me` (a peer's receipt that does not tag you).

## Errors

`RecipientNotReached` or `NoRelayReachable`; see [the error table](./concepts.md#errors). In both cases roll the local "sent up to" value back.

## Group conversations

Use `AppMessages.send(groupSeenReceipts.draft(author, ids))` to acknowledge one to 64 visible group messages from the same author. Use the original rumor ids even after edits. Only the author gets the encrypted [app message](./app-messages.md). There is no self copy or push notification. Retry a failed send while the messages remain visible and receipts are enabled.

For an `AppMessageReceived`, call `groupSeenReceipts.decode(event)`. A matching message returns `Some(ids)`. Count the authenticated `event.from` once for each of your own group messages whose recipients include that key. The original rumor binds the participant list, so no group name or participant list travels in the receipt. Keep these receipts separate from the direct conversation's cursor.
