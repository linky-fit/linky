# Offers

A proxy payment coordinates a bank transfer with one payer in exchange for an agreed number of sats. [Linkstr](../../linkstr/docs/payment-kinds.md#bank-offers) handles delivery. This package builds drafts and applies the [exchange rules](../../../docs/proxy-payments/XX.md) to authenticated messages.

## Open an offer

Call `bankPaymentTerms(spdPayload)` on the scanned QR. Stop if it returns `null`. For Pix, use a plain [static QR](./bank-qr.md) with a fixed amount. Choose the reimbursement in whole sats and generate one unpredictable offer id. Keep the QR on the originating device. Invite each peer with `bankPaymentOfferedDraft({ to, offerId, offerer, ...terms, amountSat, nowSec })`. The default deadline is five minutes from sending. To share a deadline across recipients pass `expiresAtSec`.

## Apply messages

Keep one state per local identity. Pass every authenticated inbox event, including backfill, and every successful send's `receipt.snapshot` through the same function.

```ts
import {
  applyBankPaymentOfferSnapshot,
  emptyBankPaymentOfferState,
} from "@linky-fit/proxy-payment";
import type { BankOfferInboxEvent, Pubkey } from "@linky-fit/linkstr";

let state = emptyBankPaymentOfferState;
function apply(event: BankOfferInboxEvent, me: Pubkey) {
  const result = applyBankPaymentOfferSnapshot(state, event, me);
  state = result.state;
  return result.accepted;
}
```

Each thread's local `offerId` is scoped to the offerer. Always use the response draft builder to send the original `wireOfferId` back to the peer. On an incoming selection with a missing or inconsistent QR, `spdPayload` is null. Do not pay or report a payment. Contact the offerer to arrange cancellation.

Use the returned list for notifications. Read the updated state for actions, even when the list is empty. A delayed message can add evidence to a closed thread. The reducer buffers up to 256 early events. If it loses history, reload the relevant inbox before acting. `decodeBankPaymentOffer` reads a local chat row for presentation only.

## Respond

Call `bankPaymentOfferResponseDraft(offer, nextStatus, me, nowSec, options)` on the current thread. Stop on `null`. Acceptance keeps the original deadline. Either side can move a live deadline with a later `expiresAtSec`: the offerer repeats `offered` (also to a payer who accepted) or `bank_details_sent`, the payer sends `extended`. The thread keeps its status and the greatest deadline, and an extension never overwrites a reply. An applied `extended` is in the returned list too; skip it if you only notify about new phases. Only selection includes `spdPayload`, which must match the terms. Reserve one payer durably before sending, even if the device loses connectivity. Retry only with that payer.

Expiry ends permission to start a transfer. After selection, leave the offer open for a report or manual reconciliation. A late `bank_paid` survives cancellation without reopening the offer. Independently confirm the transfer before reimbursing. On an uncertain wallet result, check the wallet and talk to the payer. After successful reimbursement, retry only the final message.

## Selectors

All selectors take `state.offers` and are pure; the consumer's effects run on them.

- `activeBankPaymentOffers(offers, nowSec)`: peers with a live thread of an offer that has not ended, plus the next expiry to re-render at.
- `bankPaymentOfferResponderSteps(offers, me)`: per own offer, the `winner` who already holds the bank details (`bankDetailsSentAtSec`, even when that snapshot merged as stale), else the earliest `candidate` acceptance (ties by peer), and the `losers` still offered or accepted. The consumer sends `bank_details_sent` to the candidate and, once delivered, `accepted_by_other` to the losers. `hasPendingBankPaymentOfferResponderWork(offers, me, nowSec)` says whether an unexpired acceptance still waits for bank details that nobody holds yet.
- `bankPaymentOfferDetailsRecipient(step, pin)`: the thread to send the bank details to now. The `pin` (`BankPaymentOfferDetailsPin`) is the payer the consumer reserved the details for in storage that survives a crash, and whether a relay accepted that payer's copy. Without a pin it returns the candidate; the consumer must commit the pin before sending. With a pin it returns only the pinned payer, while they are `accepted` or hold undelivered details (`bank_details_sent`, the self copy landed but theirs did not), and never once another payer holds the details. Pass `null` only when storage that is written before every send holds no pin; a consumer that cannot read its record must send nothing, because after a crash it cannot tell whether the details already left.
- `ownBankPaymentOfferExpiries(offers, me)` returns the last live invitation deadline per unselected offer. Only these groups are eligible for automatic cancellation.
- `bankPaymentOfferGroupResponses(offers, offerId, "canceled" | "settled")`: the threads a whole-offer status must still reach (never canceling a settled thread) and the single peer that gets the push for a cancellation.
- `recentBankPaymentOfferOutcomesByPeer(offers, me, nowSec, limit)`: for each peer, the `BankPaymentOfferOutcome` of my last `limit` ended (terminal or expired) offers to them, oldest first: `settled` when they paid, `canceled` when they held the bank details but the thread ended unsettled, `unaccepted` when they never accepted. A live offer and an acceptance that lost to another peer or whose group was canceled before any bank details are left out.

## Stagger

`bankPaymentOfferStaggerQueue({ peers, delaySec, firstSentAtSec, currency, ... })` turns the recipients after the first one into a `BankPaymentOfferStaggerRecord` (a `Schema`, persistable; the record includes both amounts and the currency), or `null` for no peers: each peer is due at `firstSentAtSec + (index + 1) * delaySec` and the queue expires with the first send's phase. `bankPaymentOfferStaggerDue(record, offers, nowSec)` splits due peers into `send` and `alreadyOffered` (another tab sent it) and reports `nextDueAtSec`. `isBankPaymentOfferStaggerRecordExpired(record, nowSec)` treats a future `createdAtSec` as expired too. `isBankPaymentOfferStaggerQueueOpen(record, offers)` is false once any recipient moved past `offered`/`declined`; the consumer then drops the queue.

## Currencies and mutual contacts

Linky shares the currencies a user can pay in through `proxyPaymentCurrencies` in the encrypted listings document (kind 34133). To show availability, check that the author is a saved, unblocked contact whose document reached the reader, then call `advertisedProxyPaymentCurrencies(document, null)`. An explicit empty list lets a requester confirm the contact relationship without offering to pay in any currency.

Check the relationship again before sending an offer, accepting it or handing over the bank details. Keep later confirmations and reimbursement available for transfers already underway.

For the user's own settings, `advertisedProxyPaymentCurrencies(document, status)` falls back to the general profile status (kind 30315) only if the document has no currency list. This lets a client import older preferences. `parseProfileGeneralStatus(status)` separates a trailing currency list from the status text and drops unsupported codes. Publish only the text in the public profile.
