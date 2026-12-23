# Melt

`Melt` pays a bolt11 invoice from one mint's balance. Quote first, show the most the payment can cost, then melt with the same invoice, the quote id and that maximum.

To fund a melt from specific proofs only, set `sourceProofIds` on the draft passed to `melt`. A shortage fails with `InsufficientFunds` even if other available proofs could pay. The quote alone carries no selection.

When `sourceProofIds` restricts funding to a single receive, pass its `sourceOperationId` to keep the receive linked to the melt record, the funding swap's outputs, any untouched spendable proofs in scope and the refunded fee reserve. For a scoped payment without a receive id, the link points to the melt itself. A failed payment returns the replacement proofs to that receive for review. The link never selects proofs.

## Example

```ts
import { Effect } from "effect";
import { Melt, MeltDraft } from "@linky-fit/linkshu";
import type {
  Amount,
  Bolt11Invoice,
  MeltQuote,
  MintUrl,
} from "@linky-fit/linkshu";

// Step 1: price it. Touches no proof; show `cost.maxTotal` to the user.
const priceInvoice = (mint: MintUrl, invoice: Bolt11Invoice) =>
  Effect.gen(function* () {
    const melt = yield* Melt;
    return yield* melt.cost(
      yield* melt.quote(new MeltDraft({ mint, invoice })),
    );
  });

// Step 2: once the user confirms, pay the priced quote, never above the confirmed total.
const payQuoted = (
  invoice: Bolt11Invoice,
  quote: MeltQuote,
  maxTotal: Amount,
) =>
  Effect.gen(function* () {
    const melt = yield* Melt;
    return yield* melt.melt(
      new MeltDraft({
        mint: quote.mint,
        invoice,
        quoteId: quote.quoteId,
        maxTotal,
      }),
    );
  });
```

Pick `mint` as for a send: one mint pays the whole invoice, and `planSendMint` ([send.md](./send.md)) chooses it from the per-mint balances.

`cost(quote)` returns a `MeltCost`: `maxTotal = amount + feeReserve + inputFee`, where `inputFee` is the cashu input fee (NUT-02) of the melt inputs plus that of the swap that cuts them out of the balance, counted over every `available` proof at the mint that swap could pick: none worth no more than its own input fee, and none larger than the smallest that covers the payment alone. `spendable` is what the balance at the mint can put towards the payment: the proofs worth more than their own input fee, so it can be lower than the mint's entry in `Tokens.balances`. When it is below `maxTotal` the payment may fail; price the invoice at another mint. `cost` reads the stored proofs without a NUT-07 check, so no proof changes state. With `maxTotal` on the draft, `melt` picks the swap's proofs first and fails before anything moves, with no melt operation written and no request sent: with `MaxTotalExceeded` (`total` is what it would take) when that swap and its inputs would cost more, which happens when the balance changed since the cost was read, and with `PaymentFailed` when a proof's keyset is missing from the mint's keysets, so its fee is unknown.

The receipt carries `paidAmount`, `feeReserve`, `feePaid` (what the melt inputs lost beyond invoice and change: the Lightning fee and their input fee, may be 0), `swapFee` (the funding swap's input fee, preserved on resume and defaulting to zero for older records without it) and `changeAmount` (all signed change, including any already collected by another device). The balance went down by `paidAmount + feePaid + swapFee`. `preimage` is the proof of payment the mint returned, null when it named none (a mint that paid its own invoice may not have one). It is on the receipt only, from `melt`, `meltEnvelope` or the `resumePending` pass that settled the melt, never on the stored operation; keep it with the payment and out of logs. Omitting `quoteId` makes `melt` request a fresh quote. `status(quote)` re-reads a quote's state (`"UNPAID" | "PENDING" | "PAID" | null`) without side effects.

## How it works

`quote` costs nothing and touches no proof. `melt` runs in this order:

1. Price and select sources concurrently. Fetch or re-check the quote (it must be `UNPAID`, else `PaymentFailed`, and not past `expiresAt`, else `QuoteExpired`) while NUT-07 filtering `available` proofs at `mint` (spent ones are marked `spent`, which sticks even if pricing fails). The confirmed unspent total must cover `amount + feeReserve`, else `InsufficientFunds`.
   Then the quote's lease is taken and held until `melt` returns, so `resumePending` in the same browser, woken by the new record, leaves the melt alone. A lease it cannot get within 15 s fails with `PaymentFailed`, nothing sent.
2. Swap fee-inclusive. Exactly `amount + feeReserve` plus the swap's own input fee is swapped out under the counter lock.
3. Persist before melting. When the counter lock is free, the deterministic counter advances past the full NUT-08 blank range of the first attempt. A `pending` `melt` operation (quote, invoice, amounts, `inputsTotal`, and that range's first slot as `counter`, or null when the lock was busy) is inserted; then one write stores the melt inputs `held` under it and the remainder `available`, and marks the consumed sources `spent`. From here on the payment is reconstructible from the stores alone.
4. Melt and settle. The first attempt sends the blanks of the slot the operation names, reserving and recording one first if it names none. A counter collision is retried, up to five attempts in all, only while the quote reads `UNPAID`: the retry writes its new slot to the operation's `counter` and advances the counter past its blank range before the request leaves.

| Mint answer              | Result                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PAID`                   | change stored `available`, held inputs `spent`, melt `paid`; receipt resolves. `PaymentPending` with the inputs still `held` when the change had to be restored and that failed                                                                                                                                                                                                                 |
| `UNPAID`                 | held inputs back to `available`, melt `unpaid`; `PaymentFailed`                                                                                                                                                                                                                                                                                                                                 |
| `PENDING`                | polled briefly; then `PAID`/`UNPAID` as above, or `PaymentPending` with the inputs still `held` under the `pending` melt                                                                                                                                                                                                                                                                        |
| response lost (network)  | the quote is checked once; `PAID` as above, `UNPAID` as above only for a melt created 120 s or more ago, else `PaymentPending` with the inputs still `held`, as for no answer. Never surfaces as `MintUnreachable`                                                                                                                                                                              |
| mint rejects the request | the quote is checked once, as the mint may have paid all the same (an unreadable reply counts as a rejection). `PAID` restores change, `UNPAID` retries a counter collision as above, else releases inputs and fails with `MintRejected` (`CounterLockTimeout` when a retry could not reserve its slot), and any other state or a failed check is `PaymentPending` with the inputs still `held` |

### `resumePending`

A `PaymentPending` failure, or a crash after step 3, leaves a `pending` melt with `held` inputs. `resumePending` asks the mint about each one and returns a `MeltResumeResult` per melt still pending when its turn comes. It can run on any device while another one pays: the mint answers `UNPAID` until the melt request reaches it, so an `UNPAID` for a melt younger than 120 s (the record's `createdAt` against this device's clock) keeps the inputs held, and a `PAID` melt settled twice imports its change once. A device clock off by more than that window, or an older linkshu without it, can still release the inputs of a melt another device is paying. The shared rules (when to run it, why only the mint's answer retires a record) are in [concepts.md](./concepts.md#resuming-interrupted-operations).

| Mint answer      | `status`     | What happened                                                                                                                                                                              |
| ---------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PAID`           | `paid`       | change reclaimed via NUT-09 over the recorded blank slot and stored `available`; inputs `spent`; `receipt` is set. `pending` while the record has not synced the blank slot of its attempt |
| `UNPAID`         | `unpaid`     | inputs back to `available`; melt `unpaid`. Only for a melt created 120 s or more ago, else `pending`                                                                                       |
| `PENDING`        | `pending`    | inputs and melt untouched; also a melt `melt` is still paying in this browser, which the mint is not asked about                                                                           |
| no usable answer | `unresolved` | inputs and melt untouched; the mint could not be loaded, did not answer within 30 s, or rejected the change reclaim                                                                        |

```ts
import { Effect } from "effect";
import { Melt } from "@linky-fit/linkshu";

const settleInterruptedMelts = Effect.gen(function* () {
  const melt = yield* Melt;
  for (const result of yield* melt.resumePending) {
    console.log(result.status, result.quoteId, result.receipt?.feePaid);
  }
});
```

An input can sync in from another device after its melt closed here (a melt operation synced ahead of its proof rows). Each `resumePending` also settles such inputs by the melt's outcome, with reason `melt-late-input`: `spent` under a `paid` melt, else back to the melt's envelope or to the balance.

Do not pay the invoice again while a melt is pending: `melt` with the same `quoteId` fails with `PaymentFailed`, nothing sent, while this store holds a `pending` or `paid` melt for it or the quote is not `UNPAID`. `held` inputs are not a transfer; `Tokens.returnToWallet` cannot release them, only the mint's answer through `resumePending` does.

## Paying from an envelope

`meltEnvelope(draft)` pays an invoice with an open envelope's proofs ([envelope.md](./envelope.md)). The invoice must ask for exactly the envelope's amount, else `PaymentFailed` before anything moves. `available` proofs at the same mint cover only the fee reserve and the input fees: that much is swapped out fee-inclusive as for `melt`, nothing when both are zero. As in `melt`, those proofs are NUT-07 filtered while the quote is priced, so spent ones are marked `spent` even when the melt then needs none of them. A failed check fails the melt only when it needs them.

Set `envelopeOnly` when an existing envelope can still be spent but the balance at its mint is off limits. This skips balance selection. If paying requires any extra fees or reserve, the call fails with `InsufficientFunds` and leaves the envelope held.

```ts
import { Effect } from "effect";
import { EnvelopeMeltDraft, Melt } from "@linky-fit/linkshu";
import type { Bolt11Invoice, EnvelopeKey, MintUrl } from "@linky-fit/linkshu";

const payFromEnvelope = (
  mint: MintUrl,
  key: EnvelopeKey,
  invoice: Bolt11Invoice,
) =>
  Effect.gen(function* () {
    const melt = yield* Melt;
    return yield* melt.meltEnvelope(
      new EnvelopeMeltDraft({ mint, key, invoice }),
    );
  });
```

The envelope's proofs move `held` under the `melt` operation with the other inputs, and the melt operation keeps the envelope's token text, so whichever device settles the melt knows which inputs are the envelope's. The melt runs and resumes as above. When the mint answers `PAID` the envelope closes `done`; when the melt ends `unpaid` or `failed`, the envelope's proofs go back `held` under the envelope (whose operation is stored first if it has not synced to this device) and only the other inputs return to the balance, so the next attempt pays from the same envelope. Two wallets melting one envelope for different invoices end the same way: the mint pays one melt and rejects the other's spent inputs, the loser's envelope proofs go back under its envelope, and its next `Envelope.state` reads `spent`. It fails with `EnvelopeNotFound` when the envelope is not open here and with `EnvelopeBusy` when another context holds its lease.

## Errors

| Tag                | Kind       | When                                                                                                               | Balance                                                                          |
| ------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `QuoteExpired`     | definitive | quote past `expiresAt`                                                                                             | intact; request a new quote                                                      |
| `PaymentFailed`    | definitive | mint reported `UNPAID`, or the quote was not `UNPAID` when melting started                                         | inputs back in balance; pay again with a new quote                               |
| `PaymentPending`   | pending    | the melt was sent and is not settled: the mint gave no final answer, or it paid and the change is not restored yet | inputs `held` under the `pending` melt `operationId`; `resumePending` settles it |
| `MaxTotalExceeded` | definitive | with `maxTotal`: the inputs the melt picked would cost more; nothing sent                                          | intact; price again                                                              |

`InsufficientFunds` (`required` carries `amount + feeReserve`), `MintRejected`, `MintUnreachable`, and `CounterLockTimeout` are in [errors.md](./errors.md). A `MintUnreachable` from `melt` means the melt request never left: no melt operation exists. When the funding swap's answer was the one lost, the next spend from that mint returns what it took to the balance.

## Related

- [mints.md](./mints.md#lightning-fee-probe): estimate the Lightning fee before there is an invoice
- [lightning-utilities.md](./lightning-utilities.md): invoice preview, LNURL invoice fetch
- [topup.md](./topup.md): the same resume pattern for incoming Lightning
