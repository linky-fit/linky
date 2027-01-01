# Payment kinds

Payment notices (24133) wake a peer after a Cashu token was sent in chat. Bank offers (24141) coordinate a bank transfer and reimbursement. Both travel inside gift wraps. See [concepts.md](./concepts.md) for shared vocabulary and errors.

## Payment notices

`PaymentNotices.send(draft)` tells a peer "I just paid you" so their device can wake up and ingest the token that travelled in chat. The notice is a kind 24133 rumor wrapped **once**, to the recipient, and the wrap is push-marked, so a push server delivers a notification even though the token message itself was not push-marked ([chat.md](./chat.md#sending)). Send it after the token message was sent or enqueued; the token may still be in flight when the notice lands. In React use the `sendPaymentNotice` command.

```ts
import { Effect } from "effect";
import {
  PaymentNoticeDraft,
  PaymentNotices,
  type Pubkey,
} from "@linky-fit/linkstr";

const notifyPaid = (peer: Pubkey, offerId?: string) =>
  Effect.flatMap(PaymentNotices, (notices) =>
    notices.send(
      new PaymentNoticeDraft({
        to: peer,
        ...(offerId === undefined
          ? {}
          : { context: "bank_payment_offer", offerId }),
      }),
    ),
  );
```

`context` and `offerId` link the notice to a bank offer; leave both out for a plain contact payment. The receipt has no `selfCopy`: a notice is a signal, not state your other devices need. Not an outbox operation; when the send fails only the wake-up is lost.

### Wire format

Kind 24133. Tags, in order: `p` to, `p` author, `client`, `["linky", "payment_notice"]`, then `["context", context]` and `["offer", offerId]` when set. Content: the literal string `payment_notice`. One gift wrap to the recipient, always push-marked. A notice carries no value and is never ingested as a wallet event.

### Receiving

`PaymentNoticeReceived` means `from` paid you. The token arrives on the same inbox as a `ChatMessageReceived` with a `TokenBody`, and that handler is where you ingest it. Treat the notice as a wake-up: make sure the inbox is open, and show a notification for a `live` notice unless a matching token message is already stored. A push-opened process can get the same fact from `fetchWrapEvent` ([inbox.md](./inbox.md#fetchwrapevent-for-notification-opens)).

Drop reason: `invalid-notice` (wrong `linky` tag, not p-tagged to you, or authored by you; there is no own echo).

### Errors

`WrapNotDelivered`: no relay accepted the single wrap.

## Bank offers

Use `BankOffers.send` or the React command `sendBankOffer` once per peer and step. Configure DM relays for NIP-17 routing. A draft for an invitation might look like this.

```ts
import {
  BankOfferDraft,
  BankOfferId,
  UnixSeconds,
  type Pubkey,
} from "@linky-fit/linkstr";

const invite = (to: Pubkey, offerId: BankOfferId, now: UnixSeconds) =>
  new BankOfferDraft({
    to,
    offerId,
    status: "offered",
    amountSat: 10000,
    fiatAmount: "250.00",
    currency: "CZK",
    expiresAtSec: UnixSeconds.make(now + 300),
  });
```

Generate a fresh `BankOfferId.make(crypto.randomUUID())` per offer. Every message repeats the same exact terms. Supply an absolute deadline on invitations and selections, and on `extended`, with which a payer moves the current deadline later. Supply the bank QR as `spdPayload` only when selecting a payer. Linkstr adds an optional `["linky", "bank_payment_offer"]` tag. The client id stays local.

The receipt's `snapshot` is the same fact as an `OwnBankOfferSnapshotConfirmed` inbox echo. Apply either, and any `BankOfferSnapshotReceived` from the peer, with the offer reducer in `@linky-fit/proxy-payment`. Linkstr validates message shape and identifies the author. The application must check the invitation, selection, deadlines and bank instructions before acting.

Correct an `InvalidBankOffer` before retrying. A delivery error can leave one copy published. For `offered`, `accepted` and `bank_details_sent`, Linkstr requires the self copy first so a restart can recover the invitation, consent and payer selection. Other steps go to the recipient first. Retry the same action with the same payer and terms. A relay acknowledgement cannot prove either payment. `shouldPushBankOfferStatus` defaults to sending a push marker except for `settled`, `canceled` and `extended`. Override with `pushMark` when needed.

### Wire format

Kind 24141 uses one `p` for the other participant, followed by `offer`, `status`, `sat`, `fiat` (decimal amount and currency), the phase deadline `expires` when applicable, and the optional Linky marker. Order is immaterial. Content is empty except for the raw bank QR on `bank_details_sent`. Malformed messages drop as `invalid-bank-offer`.
