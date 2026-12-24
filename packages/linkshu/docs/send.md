# Send

`Send` swaps an exact amount out of one mint's balance and hands you an encoded token. The send proofs stay in the inventory as `handedOut` under a `send` operation until the recipient claims them or you return them.

## Example

```ts
import { Effect } from "effect";
import { Send, SendDraft } from "@linky-fit/linkshu";
import type { Amount, MintUrl } from "@linky-fit/linkshu";

const issueToken = (mint: MintUrl, amount: Amount) =>
  Effect.gen(function* () {
    const send = yield* Send;
    const receipt = yield* send.send(
      new SendDraft({ mint, amount, memo: "coffee", produceAs: "issued" }),
    );
    return receipt.tokenText; // show as QR / share
  });
```

Pick `mint` from `Tokens.balances.perMint`; sends never cross mints. `planSendMint({ balances, amount, isPreferredMint })` is one such policy, as a pure function: of the mints whose balance covers `amount` it takes the largest one `isPreferredMint` rejects, and a preferred mint only when no other mint covers it, so a wallet drains foreign balances first. Make `isPreferredMint` match the wallet's default mint under every spelling its funds are stored under (balances key a mint by the exact URL its proofs were stored under); the result is always one of those stored URLs, ready to pass as `mint`. It returns `null` when no single mint covers `amount`; [autoswap.md](./autoswap.md#planning-a-move) plans the move that would. `rankSendMints` takes the same arguments and returns every mint that covers `amount` in that order, `planSendMint`'s pick first, for a caller that moves on to the next mint when one cannot pay. Neither function knows the fees, so a mint they name may hold `amount` but not the fee on top. A send or melt then fails with `InsufficientFunds`; that and `MintUnreachable` mean nothing was sent, so the next mint can take the same payment ([errors.md](./errors.md)). Both `tokenText` and `proofs` on the receipt are spendable secrets; keep them out of logs.

## How it works

1. Check the amount. Whoever redeems the token pays the mint's input fee on its proofs (NUT-02). `amount` has to exceed that fee, else `AmountConsumedByFee` before any inventory change.
2. Select sources. A previous swap at `mint` whose answer was lost is settled first ([concepts.md](./concepts.md#deterministic-counters-and-the-lease)). Every `available` proof at `mint` goes into one NUT-07 check. Proofs reported `SPENT` are marked `spent` right away, whatever happens next. Only proofs reported `UNSPENT` are offered.
3. Check funds. Offered total below `amount` fails with `InsufficientFunds` before any mint write.
4. Swap under the counter lock into fresh send proofs plus change; collisions are retried as in [receive.md](./receive.md).
5. Persist the send: a `send` operation in the `produceAs` status with the token text, then the send proofs `handedOut` under it.
6. Persist change `available`, then mark the consumed inputs `spent`. Offered proofs the swap passed through untouched stay `available`. Funds are never outside the store, even if the process dies mid-flow.

### Choosing `produceAs`

| Value       | Use when                                                                        | Then                                                                                                        |
| ----------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `"issued"`  | the token is shown to someone (QR, share sheet)                                 | watch it with `Validation.checkIssued`; the send closes `done` once the mint reports every proof spent      |
| `"pending"` | the token travels through a channel you confirm separately (message, HTTP POST) | on confirmed delivery `Tokens.forget(operationId)`; on failed delivery `Tokens.returnToWallet(operationId)` |

`Tokens.returnToWallet` re-receives the token, so the copy the recipient holds dies at the mint. Recovery is attempted, not guaranteed: a transient failure leaves the send for a retry ([tokens.md](./tokens.md#returntowallet)).

### Locking to a key (NUT-11)

Set `lockTo` to make a token only one key's holder can receive: the send proofs are P2PK outputs locked to that pubkey, and the receipt's `lockTo` repeats it. Build it with `parseP2pkPubkey(text)`, which takes a compressed hex key, an x-only hex key or an `npub` (x-only keys become the even-y `02…` point, so a Nostr key's holder can sign for them) and returns `null` for anything that is not a point on the curve.

```ts
import { Effect } from "effect";
import { parseP2pkPubkey, Send, SendDraft } from "@linky-fit/linkshu";
import type { Amount, MintUrl } from "@linky-fit/linkshu";

const lockedFor = (mint: MintUrl, amount: Amount, ownerNpub: string) =>
  Effect.gen(function* () {
    const lockTo = parseP2pkPubkey(ownerNpub);
    if (lockTo === null) return null;
    const receipt = yield* (yield* Send).send(
      new SendDraft({ mint, amount, produceAs: "pending", lockTo }),
    );
    return receipt.tokenText; // deliver it; the owner receives it with its key
  });
```

The mint must list NUT-11 in its info (`Mints.info(mint).supportsP2pk`); otherwise the send fails with `LockingUnsupported` before anything changes. The locked outputs carry random secrets, so they use no counter slots and `Restore` cannot find them; this device stores them in the `KeyValueStore` before the swap leaves and removes them once the token is booked. When the answer is lost the send fails with `MintUnreachable` and the sent amount is gone from the balance, or will be: send again from this device with the same `mint`, `lockTo`, amount, and `includeRecipientFee`, and do not pay the recipient another way. If the mint ran the swap, `send` hands over that token with `feePaid` and `changeAmount` 0, and `cost` prices it at its face amount; if not, it swaps for the same outputs, which the mint signs only once, so a first request that arrives late cannot pay twice. The send is still a `send` transfer with its proofs `handedOut`, so `Validation.checkIssued` closes it once the key holder claims it; `Tokens.returnToWallet` cannot take it back without the key and fails with `TokenLocked`.

### Fees

Sends are exact-amount: the recipient receives `amount`. The mint's input fee comes out of the change, so `feePaid = offered - amount - changeAmount`. With `includeRecipientFee: true` the send also carries the input fee its recipient pays to redeem the proofs, so the recipient nets `amount`; the receipt's `amount` is then the larger face value. A NUT-18 payment needs it, because request amounts are net of that fee. If the offered proofs cannot cover `amount` plus the fee, the mint's rejection is reported as `InsufficientFunds`. There is no amount step-down in the package; the caller decides whether to retry lower.

To show the user the most a send can cost, price the draft with `Send.cost(draft)` and pass its `maxTotal` back in the draft. It is `amount`, the recipient's fee when `includeRecipientFee` is set, and the swap's input fee counted over every proof at the mint it could pick. It checks the `available` proofs with the mint first, as `send` does, so a proof the mint reports `SPENT` is marked `spent`, one it holds back is not priced, and a swap whose response was lost is recovered. `spendable` is what the balance can put towards the send; below `maxTotal`, the send may fail, so prefer another mint. A mint that leaves one of these requests unanswered for 15 seconds is `MintUnreachable`. With `maxTotal`, `send` picks the swap's proofs first and fails with `MaxTotalExceeded` before anything moves when they would cost more, which happens when the balance changed since it was priced. When a proof's keyset is missing from the mint's keysets, so its fee is unknown, it fails with `MintRejected`.

### Replacing a token to fit a size limit

For an issued bearer token, call `Send.replacementAmounts(transfer, maxLength)` with the space left for the token text in ASCII bytes, excluding any URI or record header. The result offers up to one lower and one higher amount at the same mint, keeping the note. It uses the mint’s denominations and fees and the local balance. It does no swap and reserves nothing. An empty list means no alternative was found. If loading the mint fails, keep the current token and retry later.

Only after the user chooses, call `Tokens.returnToWallet` and wait for success before issuing the selected amount. Copies of the original stop working. Fees or balance changes may prevent the new send, in which case the return still stands. Check the actual encoded size again before writing.

## Errors

On every failure the unspent sources stay `available`; proofs the pre-check found spent are already `spent`.

| Tag                   | When                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------- |
| `InsufficientFunds`   | confirmed-unspent balance at `mint` is below `amount`, or the swap could not cover fees |
| `AmountConsumedByFee` | `amount` does not exceed the input fee the recipient pays to redeem the token           |
| `LockingUnsupported`  | `lockTo` is set and the mint does not advertise NUT-11                                  |
| `MaxTotalExceeded`    | with `maxTotal`: the proofs the send picked would cost more; nothing sent               |

`MintUnreachable`, `MintRejected`, and `CounterLockTimeout` are in [errors.md](./errors.md).

## Related

- [tokens.md](./tokens.md): `markIssued`, `markPending`, `markExternalized`, `forget`, `returnToWallet`
- [validation.md](./validation.md): `checkIssued` closes claimed sends
