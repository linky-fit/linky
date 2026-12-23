# Autoswap

`Autoswap` moves funds from one mint to another: it quotes a topup at the target, pays that invoice by melting at the source, and mints at the target. Without an `amount` it sweeps the source's whole balance; with one it moves exactly that much, and `estimate` prices such a move first. When to trigger it is caller policy; the package never swaps on its own.

To move only a token you just received, pass its receipt’s `proofIds` as `sourceProofIds` on both the estimate and the claim. Only those available proofs count, including for the funding melt. If they no longer cover the confirmed move, other funds stay untouched. An empty list offers nothing. Pass the receipt’s `operationId` as `sourceOperationId` to link the stored autoswap to its receive for history, including when a pending claim resumes later. The link never selects proofs. When both fields are supplied, replacement proofs from funding keep the receive ID so the wallet can review the returned funds together if the payment is rejected.

The receipt of `claim` carries both parts of the cost: the move took `movedAmount + feePaid + swapFee` from the source. For a swap completed earlier, find the paid `melt` at its `sourceMint` with the same invoice. Add the melt's `swapFee` and `feePaid` for the total cost after change. If either is missing, the total is unknown. The fee reserve can include funds returned as change.

## Example

```ts
import { Effect } from "effect";
import { Amount, Autoswap, AutoswapDraft } from "@linky-fit/linkshu";
import type { MintUrl } from "@linky-fit/linkshu";

const moveAmount = (sourceMint: MintUrl, targetMint: MintUrl, sat: number) =>
  Effect.gen(function* () {
    const autoswap = yield* Autoswap;
    const draft = new AutoswapDraft({
      sourceMint,
      targetMint,
      amount: Amount.make(sat),
    });
    const estimate = yield* autoswap.estimate(draft);
    console.log(
      "about",
      estimate.totalFromSource,
      "sat leaves the source (estimate)",
    );
    const receipt = yield* autoswap.claim(draft);
    return receipt.movedAmount; // sat that arrived at the target
  });
```

Omit `amount` to sweep. These calls follow the default rules, which size and price a move with an input-fee allowance; the estimate is a guide, and the move may take more than its `totalFromSource`. To hold a move to the total the user confirmed, price it with `{ exact: true }` and pass that total as `maxFromSource`, which opts the claim into the exact rules. To deliver exactly the arrival a sweep's exact estimate showed, confirm it as `amount: estimate.amount`:

```ts
const moveConfirmed = (sourceMint: MintUrl, targetMint: MintUrl) =>
  Effect.gen(function* () {
    const autoswap = yield* Autoswap;
    const estimate = yield* autoswap.estimate(
      new AutoswapDraft({ sourceMint, targetMint }),
      { exact: true },
    );
    // Show estimate.amount and estimate.totalFromSource; once confirmed:
    return yield* autoswap.claim(
      new AutoswapDraft({
        sourceMint,
        targetMint,
        amount: estimate.amount,
        maxFromSource: estimate.totalFromSource,
      }),
    );
  });
```

At startup, and whenever connectivity returns, drain interrupted swaps:

```ts
const resumeSwaps = Effect.gen(function* () {
  const autoswap = yield* Autoswap;
  for (const result of yield* autoswap.resumePendingClaims) {
    // result.status: "claimed" | "not-claimable-yet" | "dropped"
    console.log(result.status, result.quoteId, result.amount);
  }
});
```

## How it works

1. Size. `available` proofs at the source are NUT-07 filtered; spent ones are marked `spent`. A sweep starts at the confirmed unspent balance minus the source's cashu input-fee allowance (the active keyset's fee over every confirmed proof). An explicit `amount` plus that allowance must fit the confirmed balance, else `InsufficientFunds` before any operation is written.
2. Quote at the target for that amount. With an explicit `amount` the quote is asked for while step 1 runs, so an `InsufficientFunds` there leaves an unpaid target quote to expire.
3. Persist the claim as a `pending` `autoswap` operation (`mint` is the target, `sourceMint` the source) before the invoice can be paid.
4. Melt at the source against the target's invoice through [`Melt`](./melt.md): fee-inclusive swap, inputs `held` under a `melt` operation, change persisted.
5. Wait for the target to see the payment, then mint through the same claim machinery as [topup](./topup.md): proofs stored `available` before the operation closes `done`.

A melt `InsufficientFunds` costs only an unpaid quote, because the melt prices itself before touching a proof; that attempt's operation closes `failed`. A sweep retries with up to four progressively smaller amounts to leave room for the Lightning fee reserve; if none fits, the last `InsufficientFunds` surfaces. An explicit `amount` makes a single attempt.

### With `maxFromSource`

A draft carrying `maxFromSource` follows the exact rules, which change three steps:

- Step 1 counts the funding swap's input fee as the exact estimate does, over every confirmed proof its selection can pick for the amount, and a sweep starts at the confirmed balance or `maxFromSource`, whichever is less, minus that fee.
- Step 2 also quotes the melt at the source and prices it as the exact estimate does, over the stored `available` proofs reread without a NUT-07 check. When that total exceeds `maxFromSource`, the attempt fails with `InsufficientFunds` (`available` is the limit, `required` the total less the fee of step 1) before any operation is written, and a sweep steps down as it does after a melt shortage.
- Step 4 pays the melt quote checked in step 2, with `maxTotal` set to `maxFromSource`, so the inputs it picks cannot take more. When the source's proofs changed since the check and they would, the melt sends nothing, the operation of step 3 closes `failed`, and `claim` fails with `MaxTotalExceeded`.

Two pools of proofs are in play. An exact estimate and the price check of step 2 read the `available` proofs the wallet has stored; step 1 sizes against the proofs the source mint confirms as spendable. A stored proof the mint reports pending is left out of step 1, so a move its estimate priced as affordable can fail with `InsufficientFunds` until that proof clears.

### Planning a move

`planMintMove({ balances, toMint })` is a pure function over `Tokens.balances.perMint`: it picks the largest balance at a mint other than `toMint` and returns a `MintMovePlan` (`fromMint`, `toMint`, `sourceBalance`, `targetBalance`, and `maxBalanceAfterMove`, their sum, an upper bound because the move pays fees), or `null` when no other mint holds funds. `mintMoveCovers({ plan, amount, spendable })` says whether that move makes `amount` payable from one mint: `amount` is above `spendable` (`WalletBalances.spendable`, the largest single-mint balance) and within `maxBalanceAfterMove`. Neither moves anything; show the plan to the user and run `claim` with `sourceMint: plan.fromMint`, `targetMint: plan.toMint` and no `amount` once they confirm.

### `estimate`

`estimate(draft)` prices a move without paying anything: a mint quote at the target, a melt quote for its invoice at the source, plus the input-fee allowance over the source's stored `available` proofs. Both quotes expire on their own; no proof changes state and no operation is written. `AutoswapEstimate.totalFromSource = amount + lightningFeeReserve + inputFee` is a guide, not a bound: the allowance leaves out the fee of the melt inputs the funding swap mints and counts only the active keyset's fee, so the move can take more; it takes less when the melt returns unused fee reserve as change. Without `amount` the estimate prices a sweep's first attempt, the balance less the allowance, whose total can exceed the balance; the sweep then steps down. `claim` does not reuse the estimate's quotes.

`estimate(draft, { exact: true })` prices by the exact rules. `inputFee` is every cashu input fee the move can pay: that of the melt inputs, which the funding swap mints fee-inclusive, plus that of the swap itself over every proof its selection can pick. The funding swap spends only proofs worth more than their own input fee, and never one larger than the smallest that covers the melt inputs alone, so the swap's fee is counted over those. `totalFromSource` is therefore the most the move can take from the source at these quotes and over the proofs stored when it prices; it takes less when the Lightning payment leaves part of the reserve unused, which comes back as change, or when the swap spends fewer proofs. The estimate measures the balance by the proofs worth spending: a proof whose input fee is at least its amount stays at the source. With an explicit `amount` above that balance it fails with `InsufficientFunds` before quoting.

Without `amount` the exact estimate prices a sweep: a bounded search for an amount whose total fits that balance. It prices the whole balance first, since no larger amount fits; while the total exceeds the balance it quotes again with the amount lowered by the excess (at most four pricings in all, else `InsufficientFunds`), then bisects between the amount that fits and the smallest one priced over it. When the total grows with the amount, the result is the largest amount that fits. The total need not grow with the amount, because a smaller amount can split into more proofs and so pay more input fees, as in a wallet holding proofs of keysets with different fees; the bisection may then return a smaller amount that fits. A sweep sends at most `4 + ceil(log2(excess))` quote pairs, where the excess is that of the last amount priced over, roughly the fees. The fitting total can stay below the balance; the difference stays at the source. `claim` does not reuse the estimate's quotes, so fees can change in between; a `claim` holding `maxFromSource: totalFromSource` then fails with `InsufficientFunds` instead of taking more.

### `resumePendingClaims`

For every `pending` autoswap, ask the target mint once. The results can omit pending autoswaps: one that a `claim` or another pass in this runtime is working on when this pass reaches it is left to that call and gets no result here. A pass works on one autoswap at a time and lets go of it once answered, so a pass started later asks again about an autoswap an earlier, still running pass has finished with, as long as that answer left it `pending`: a later pass skips one the answer closed `done` or `failed`. The shared rules are in [concepts.md](./concepts.md#resuming-interrupted-operations).

| Mint says                                     | `status`                 | Operation                                      |
| --------------------------------------------- | ------------------------ | ---------------------------------------------- |
| `PAID`/`ISSUED`, mint succeeds or reclaims    | `claimed` (`amount` set) | `done`                                         |
| `UNPAID` before the 24 h deadline             | `not-claimable-yet`      | kept `pending`; the melt may still be settling |
| `UNPAID` or `MintRejected` after the deadline | `dropped`                | `failed`                                       |
| unreachable / any other failure               | `not-claimable-yet`      | kept `pending`                                 |

## Errors

`InsufficientFunds` and `MaxTotalExceeded` close an attempt's operation `failed`, or fail before one is written: nothing was sent, so price the move again and `claim` once the user confirms. Every other `claim` failure leaves the autoswap `pending` on purpose: the source melt may already have paid the invoice. Run `resumePendingClaims` before calling `claim` again, or a second `claim` quotes a new invoice while the first may still settle.

| Tag                 | When                                                                                                                                                    | What to do                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `InsufficientFunds` | no sizing fit within four attempts, nothing to move, an explicit `amount` plus fees above the balance, or, with `maxFromSource`, a fresh price above it | ask for a smaller amount, or price the move again                              |
| `MaxTotalExceeded`  | only with `maxFromSource`: the source's proofs changed after the check, so the melt's inputs would cost more; it sent nothing                           | price the move again and ask the user to confirm the new total                 |
| `PaymentFailed`     | the source melt failed or its quote expired, or the melt settled but the target still reports `UNPAID` after the poll                                   | `resumePendingClaims` finishes it                                              |
| `PaymentPending`    | the source melt was sent but the source mint has not settled it                                                                                         | `Melt.resumePending` settles the source side, `resumePendingClaims` the target |

`MintUnreachable`, `MintRejected`, and `CounterLockTimeout` are in [errors.md](./errors.md); after any of them, `resumePendingClaims` decides the operation's fate. `estimate` fails only with `InsufficientFunds`, `MintUnreachable`, or `MintRejected` and never leaves an operation behind.

## Related

- [melt.md](./melt.md), [topup.md](./topup.md): the two halves
- [mints.md](./mints.md): `MintInfo.inputFeePpk`
