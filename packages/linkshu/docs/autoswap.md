# Autoswap

`Autoswap` moves funds from one mint to another: it quotes a topup at the target, pays that invoice by melting at the source, and mints at the target. Without an `amount` it sweeps the source's whole balance; with one it moves exactly that much, and `estimate` prices such a move first. When to trigger it is caller policy; the package never swaps on its own.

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
    console.log("at most", estimate.totalFromSource, "sat leaves the source");
    const receipt = yield* autoswap.claim(draft);
    return receipt.movedAmount; // sat that arrived at the target
  });
```

Omit `amount` to sweep. To hold a move to what the user confirmed, pass `maxFromSource`, such as the estimate's `totalFromSource` or the balance a sweep showed. A sweep without `amount` moves whatever fits after fees; to deliver exactly the arrival a sweep's estimate showed, confirm it as `amount: estimate.amount` with `maxFromSource: estimate.totalFromSource`:

```ts
const moveConfirmed = (
  sourceMint: MintUrl,
  targetMint: MintUrl,
  shownBalance: number,
) =>
  Effect.gen(function* () {
    const autoswap = yield* Autoswap;
    return yield* autoswap.claim(
      new AutoswapDraft({
        sourceMint,
        targetMint,
        maxFromSource: Amount.make(shownBalance),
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

1. Size. `available` proofs at the source are NUT-07 filtered; spent ones are marked `spent`. A sweep starts at the confirmed unspent balance, or `maxFromSource` when that is less, minus the funding swap's input fee, counted as `estimate` counts it: over every proof its selection can pick for that amount. An explicit `amount` plus that fee must fit the confirmed balance, else `InsufficientFunds` before any operation is written; a move `estimate` prices within the balance always passes this check.
2. Quote at the target for that amount. With an explicit `amount` the quote is asked for while step 1 runs, so an `InsufficientFunds` there leaves an unpaid target quote to expire. With `maxFromSource` the source also quotes the melt now and prices it as `estimate` does; when that total exceeds the limit, the attempt fails with `InsufficientFunds` (`available` is the limit, `required` the total less the input fee of step 1) before any operation is written. The melt then pays the quote checked here with `maxTotal` set to the limit, so the inputs it picks cannot take more: when the source's proofs changed since the check and they would, the melt sends nothing, the operation of step 3 closes `failed`, and `claim` fails with `MaxTotalExceeded`, so price the move again.
3. Persist the claim as a `pending` `autoswap` operation (`mint` is the target, `sourceMint` the source) before the invoice can be paid.
4. Melt at the source against the target's invoice through [`Melt`](./melt.md): fee-inclusive swap, inputs `held` under a `melt` operation, change persisted.
5. Wait for the target to see the payment, then mint through the same claim machinery as [topup](./topup.md): proofs stored `available` before the operation closes `done`.

A melt `InsufficientFunds` or `MaxTotalExceeded` costs only an unpaid quote, because the melt refuses both before it sends its request; that attempt's operation closes `failed`, so `resumePendingClaims` finds nothing to do for it. A sweep retries with up to four progressively smaller amounts to leave room for the Lightning fee reserve; if none fits, the last `InsufficientFunds` surfaces. An explicit `amount` makes a single attempt.

### Planning a move

`planMintMove({ balances, toMint })` is a pure function over `Tokens.balances.perMint`: it picks the largest balance at a mint other than `toMint` and returns a `MintMovePlan` (`fromMint`, `toMint`, `sourceBalance`, `targetBalance`, and `maxBalanceAfterMove`, their sum, an upper bound because the move pays fees), or `null` when no other mint holds funds. `mintMoveCovers({ plan, amount, spendable })` says whether that move makes `amount` payable from one mint: `amount` is above `spendable` (`WalletBalances.spendable`, the largest single-mint balance) and within `maxBalanceAfterMove`. Neither moves anything; show the plan to the user and run `claim` with `sourceMint: plan.fromMint`, `targetMint: plan.toMint` and no `amount` once they confirm.

### `estimate`

`estimate(draft)` prices a move without paying anything: a mint quote at the target and a melt quote for its invoice at the source, priced over the source's stored `available` proofs. `inputFee` is every cashu input fee the move can pay: that of the melt inputs, which the funding swap mints fee-inclusive, plus that of the swap itself over every proof its selection can pick. The funding swap spends only proofs worth more than their own input fee, and never one larger than the smallest that covers the melt inputs alone, so the swap's fee is counted over those. `AutoswapEstimate.totalFromSource = amount + lightningFeeReserve + inputFee` is therefore the most the move can take from the source at these quotes; it takes less when the Lightning payment leaves part of the reserve unused, which comes back as change, or when the swap spends fewer proofs. The estimate measures the balance by the proofs worth spending: a proof whose input fee is at least its amount stays at the source. With an explicit `amount` above that balance it fails with `InsufficientFunds` before quoting.

Without `amount` the estimate prices a sweep: a bounded search for an amount whose total fits that balance. It prices the whole balance first, since no larger amount fits; while the total exceeds the balance it quotes again with the amount lowered by the excess (at most four pricings in all, else `InsufficientFunds`), then bisects between the amount that fits and the smallest one priced over it. When the total grows with the amount, the result is the largest amount that fits. The total need not grow with the amount, because a smaller amount can split into more proofs and so pay more input fees; the bisection may then return a smaller amount that fits. A sweep sends at most `4 + ceil(log2(excess))` quote pairs, where the excess is that of the last amount priced over, roughly the fees. The fitting total can stay below the balance; the difference stays at the source. The quotes expire on their own; no proof changes state and no operation is written. `claim` does not reuse the estimate's quotes, so fees can change in between; a `claim` holding `maxFromSource: totalFromSource` then fails with `InsufficientFunds` instead of taking more.

### `resumePendingClaims`

For every `pending` autoswap, ask the target mint once. The results can omit pending autoswaps: one that a `claim` or another pass in this runtime is working on when this pass reaches it is left to that call and gets no result here. A pass works on one autoswap at a time and lets go of it once answered, so a pass started later asks again about an autoswap an earlier, still running pass has finished with, as long as that answer left it `pending`: a later pass skips one the answer closed `done` or `failed`. The shared rules are in [concepts.md](./concepts.md#resuming-interrupted-operations).

| Mint says                                     | `status`                 | Operation                                      |
| --------------------------------------------- | ------------------------ | ---------------------------------------------- |
| `PAID`/`ISSUED`, mint succeeds or reclaims    | `claimed` (`amount` set) | `done`                                         |
| `UNPAID` before the 24 h deadline             | `not-claimable-yet`      | kept `pending`; the melt may still be settling |
| `UNPAID` or `MintRejected` after the deadline | `dropped`                | `failed`                                       |
| unreachable / any other failure               | `not-claimable-yet`      | kept `pending`                                 |

## Errors

Every `claim` failure except `InsufficientFunds` and `MaxTotalExceeded` leaves the autoswap `pending` on purpose: the source melt may already have paid the invoice. Run `resumePendingClaims` before calling `claim` again, or a second `claim` quotes a new invoice while the first may still settle. After those two nothing was sent, so price the move again and `claim` once the user confirms.

| Tag                 | When                                                                                                                                       | What to do                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `InsufficientFunds` | no sizing fit within four attempts, nothing to move, an explicit `amount` plus fees above the balance, or fresh fees above `maxFromSource` | ask for a smaller amount, or price the move again                              |
| `MaxTotalExceeded`  | with `maxFromSource`: the source's proofs changed after the check, so the melt's inputs would cost more; it sent nothing                   | price the move again and ask the user to confirm the new total                 |
| `PaymentFailed`     | the source melt failed or its quote expired, or the melt settled but the target still reports `UNPAID` after the poll                      | `resumePendingClaims` finishes it                                              |
| `PaymentPending`    | the source melt was sent but the source mint has not settled it                                                                            | `Melt.resumePending` settles the source side, `resumePendingClaims` the target |

`MintUnreachable`, `MintRejected`, and `CounterLockTimeout` are in [errors.md](./errors.md); after any of them, `resumePendingClaims` decides the operation's fate. `estimate` fails only with `InsufficientFunds`, `MintUnreachable`, or `MintRejected` and never leaves an operation behind.

## Related

- [melt.md](./melt.md), [topup.md](./topup.md): the two halves
- [mints.md](./mints.md): `MintInfo.inputFeePpk`
