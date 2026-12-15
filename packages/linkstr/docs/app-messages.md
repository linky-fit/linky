# App messages

`AppMessages` carries private messages whose format your app defines itself. Each message is one gift-wrapped kind 24137 rumor, sent to the recipient only, tagged with your app's `AppNamespace` so apps sharing an identity and relays ignore each other's messages. It arrives through the [inbox](./inbox.md) as `AppMessageReceived`. For public, addressable app state use [app data](./plain-events.md#app-data-nip-78) instead.

## Typed channel

`appMessageChannel(app, schema)` binds a namespace to an effect `Schema`. Its `draft` encodes a value as JSON into an `AppMessageDraft`; its `decode` turns an `AppMessageReceived` of that namespace back into the value, or `Option.none()` when the JSON does not match the schema.

```ts
import { Effect, Option, Schema } from "effect";
import {
  AppMessages,
  AppNamespace,
  appMessageChannel,
  type Pubkey,
  type WrapInboxEvent,
} from "@linky-fit/linkstr";

const ShopMessage = Schema.Union([
  Schema.Struct({
    v: Schema.Literal(1),
    type: Schema.Literal("PaymentRecord"),
    paymentId: Schema.String,
    amountCzk: Schema.Int,
  }),
  Schema.Struct({
    v: Schema.Literal(1),
    type: Schema.Literal("EmployeeRemoved"),
  }),
]);
const shop = appMessageChannel(AppNamespace.make("myshop"), ShopMessage);

const report = (owner: Pubkey) =>
  Effect.flatMap(AppMessages, (messages) =>
    messages.send(
      shop.draft(owner, {
        v: 1,
        type: "PaymentRecord",
        paymentId: "p-1",
        amountCzk: 12300,
      }),
    ),
  );

const onInbox = (event: WrapInboxEvent): void => {
  if (event._tag !== "AppMessageReceived") return;
  const message = shop.decode(event);
  if (Option.isSome(message)) {
    // event.from sent message.value; apply it idempotently by event.messageId.
  }
};
```

`send(draft, onAccepted?)` calls the optional callback once with the wrap id as soon as the first relay accepts it. Use this to wake a phone while other relays are still responding. Keep the callback synchronous and nonthrowing. The send continues to all targets and resolves with the complete `AppMessageReceipt`, or fails with `WrapNotDelivered` when none accepted. For a message that must survive going offline, enqueue `{ _tag: "appMessage", draft }` on the [outbox](./outbox.md) instead; every retry publishes the same rumor id. Pass your own `clientId` to `draft` to recognise the same message sent twice.

Some services listen on your write relays without publishing a DM inbox. To reach one with `dmRelays` enabled, set `appMessageFallback` to `{ app: shop.app, peer: servicePubkey }` in the runtime config. Use a trusted key from your configuration. This NIP-17 compatibility exception applies only to that namespace and key, and only after discovery finds no usable inbox. It never authorizes chat messages to the service.

Nothing about the sender is implied beyond the authenticated `from`: check that it is someone your app trusts before acting on a message. The inbox replays messages after restarts, so apply them idempotently by `messageId`.

The content can carry secrets (tokens, keys). linkstr keeps it out of inspector rows; keep it out of your own logs.

## Wire format

| Kind  | Tags, in order                                                                | Content            |
| ----- | ----------------------------------------------------------------------------- | ------------------ |
| 24137 | `p` to, `p` author, `client` clientId, `linky` `app_message`, `app` namespace | the draft's string |

One recipient copy, no self copy and no push marker ([wire conventions](./concepts.md#wire-conventions)). The decoder drops a rumor without the `linky` marker, without a valid `app` tag, authored by you, or not tagging you, as `invalid-app-message`.

## Voice calls

Use `acceptsVoiceCalls(profile)` on watched kind-0 metadata before offering
a call. Only `linky_calls: "linky.voice.v1"` advertises this version. Missing
or unknown values mean unavailable. Publish `withVoiceCalls(latest, true)`
to opt in and `withVoiceCalls(latest, false)` to remove the field, preserving
other profile content. This public signal does not grant permission to ring.
Check the recipient's current preferences and contact list locally.

Use `voiceSignals.draft(peer, signal)` and `voiceSignals.decode(event)` on the
`linky.voice.v1` channel. Send directly through `AppMessages.send`. Discard
unrelated backfill, expired signals (Unix seconds), and signals from any other peer.
Choose a fresh UUID v4 with `VoiceCallId.make(crypto.randomUUID())` and give
each signal at most 30 seconds.

An `invite` carries no network addresses. Each ringing device replies
`ringing`. An answering device sends `accept` with a fresh UUID v4. The caller
sends an `offer` naming the first device to accept. Only that device sends an
`answer`, and the others stop ringing. Both descriptions include ICE candidates.
A `decline` rejects a pending invitation. A caller's `hangup` has a null device,
and the selected device ends its call with its own device UUID. Handle these
idempotently, including a hangup that arrives before the invitation. Close
the media connection on timeout or failed delivery. Never log descriptions.

If initial ICE stalls, the caller may replace its offer once with a higher
revision and `relayOnly: true`. Automatic routing gathers only TURN candidates
on this retry. Keep an explicit direct-only choice on the receiving device.
Use the same call and device ids for this and later route changes.
Only the caller sends replacement offers, increasing `revision` from the
initial zero (omitted) for each attempt. The selected answering device can
request this with `restart` naming its current revision. Echo the offer's
revision in the answer and ignore duplicates, older offers and answers
for another revision. During recovery, retry temporary delivery failures
within a fixed deadline. Never replay a past invitation to reconnect.

For native ringing, derive `voiceWake(mySecretKey, peer, recipient)` on each
side with the same recipient pubkey. Register only the digest for permitted
callers. After publishing an invite, the caller can send the key and
`receipt.recipientCopy.wrapId` to the wake service. Protect the key like
a bearer credential. A wake is a hint. Fetch that exact wrap with
`WrapInbox.fetchWrapEvent`, verify the call id, expiry and contact, and
process any cancellation for the call during catch-up.
