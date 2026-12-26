# Validation

`Validation` asks mints about stored proofs (NUT-07) and updates proof states from the answers; `inspectProofStates` reports without changing anything. It performs no swap and costs no signatures.

## Example

```ts
import { Effect } from "effect";
import { Validation } from "@linky-fit/linkshu";

const checkWallet = Effect.gen(function* () {
  const validation = yield* Validation;
  const report = yield* validation.checkAll;
  return {
    spent: report.markedSpent.length,
    offline: report.unavailableMints,
  };
});
```

## How it works

One batched checkstate per mint and unit (split into 100-proof chunks, up to 6 in flight). Per proof:

| Mint's answer                         | What happens                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `SPENT`                               | proof → `spent` (its `operationId` link is kept as history); listed in `markedSpent` |
| `UNSPENT`                             | nothing changes                                                                      |
| `PENDING` / unanswered / unrecognized | nothing changes; a missing answer is never a guess                                   |
| mint unreachable or rejects the query | whole group untouched; mint listed in `unavailableMints`                             |

### The calls

| Call                         | Proofs considered                                                   | Returns                                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `checkAll`                   | `available`                                                         | `ValidationReport`                                                                                                                               |
| `checkTransfer(operationId)` | a `send`'s `handedOut`/`externalized` proofs, or a `receive`'s text | `TransferCheckResult`; `"unavailable"` when the mint gave no usable answer                                                                       |
| `checkIssued`                | `handedOut` and `externalized`                                      | `IssuedClaimReport`; a send whose recipient spent every handed-out proof is closed `done`; one this wallet spent itself is listed in `takenBack` |
| `awaitSpent(operationId)`    | a `send`'s `handedOut`/`externalized` proofs                        | nothing, once the mint pushes that all of them are spent; no writes                                                                              |
| `inspectProofStates`         | every proof that is not `spent`                                     | `ProofStateSnapshot[]`; no writes                                                                                                                |

`checkTransfer` on a `send` marks the spent proofs and reports `spent` when all are (closing the send `done`), `live` when every proof was answered and some are unspent, `unavailable` otherwise, also when the wallet's own unfinished take-back may have spent them. A send with no handed-out proofs left reports `spent` when it is `done` or `returned`. On a `receive` it asks about the proofs in the stored text without writing anything (they are not the wallet's until accepted) and reports `spent` only when every one is. A quote operation's id fails with `OperationNotFound`.

A [`returnToWallet`](./tokens.md#returntowallet) whose answer was lost may have spent a send's proofs itself. Before treating them as claimed, `checkIssued` and `checkTransfer` ask the mint what it signed for that attempt (NUT-09). If it signed something, the send stays open and `checkIssued` lists it in `takenBack`: call `returnToWallet` for each, which books the funds without a new swap. If the mint can't answer, the send stays open and is asked about again next time.

`awaitSpent` shortens the wait for a claim at a mint that advertises the NUT-17 `proof_state` subscription, and never completes at any other mint, for a send with nothing handed out, or for one `returnToWallet` was already called on. A dropped socket is subscribed again with backoff until you interrupt the effect, which closes the subscription. It only tells you when to look: once no `reclaim` of the same proofs is running, call `checkIssued`, because that alone marks proofs and closes the send, and keep polling `checkIssued` beside it.

`inspectProofStates` returns `{ proofId, state }` per proof, `state` being `unspent`, `pending`, `spent`, or `unknown` (missing answer or unreachable mint). These are current mint answers, separate from the stored `state`, and contain no secrets.

`held` proofs belong to their melt's [`Melt.resumePending`](./melt.md#resumepending) or to their [envelope](./envelope.md); validation never touches them, even while the holder has not synced to this device (`operationId` still null). Validation never deletes a proof and never reopens a closed operation.

### When to run it

- `checkAll`: on an explicit "check all" action, not on every render; each run queries each mint in 100-proof chunks (up to 6 concurrently).
- `checkTransfer`: when opening a transfer's detail view.
- `checkIssued`: while an `issued` token is on screen, at once when `awaitSpent` completes, and periodically in the background. Share one in-flight call instead of overlapping runs.
- `inspectProofStates`: when opening or refreshing a list that shows available and pending amounts. Keep the snapshot in UI memory; do not persist mint answers as states.

## Errors

`checkTransfer` fails with `OperationNotFound` for an id that is not a transfer. `checkAll`, `checkIssued`, `awaitSpent`, and `inspectProofStates` never fail: `checkAll` lists unreachable mints in `unavailableMints`; `checkIssued` leaves proofs it cannot verify untouched and does not say so, so an empty `claimed` array does not prove every mint answered.

## Related

- [tokens.md](./tokens.md): `returnToWallet`, `forget`, transfers
- [send.md](./send.md): where handed-out proofs come from
- [concepts.md](./concepts.md#error-classification): a missing NUT-07 answer is never a guess
