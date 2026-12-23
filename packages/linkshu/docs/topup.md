# Topup

`Topup` receives over Lightning: it creates a mint quote, locked to your key where the mint allows it, hands you the invoice to display, waits for it to be paid, and mints the proofs into the balance. `adopt` mints a quote some other party created and paid on the wallet's behalf.

## Example

```ts
import { Effect } from "effect";
import {
  Amount,
  MintUrl,
  runLinkshu,
  Topup,
  TopupDraft,
} from "@linky-fit/linkshu";
import type { Bip39Seed, QuoteLockingKey } from "@linky-fit/linkshu";

const topupOnce = (
  bip39Seed: Bip39Seed,
  mint: MintUrl,
  lockingKey: QuoteLockingKey,
) =>
  runLinkshu(
    { bip39Seed },
    Effect.scoped(
      Effect.gen(function* () {
        const topup = yield* Topup;
        const handle = yield* topup.start(
          new TopupDraft({ mint, amount: Amount.make(1000) }),
          { lockingKey },
        );
        console.log("pay this:", handle.quote.invoice);
        const receipt = yield* handle.result; // resolves once paid and minted
        return receipt.operationId;
      }),
    ),
  );
```

`start` needs a `Scope`: the poll and any websocket subscription run as fibers in it. Close the scope and both stop; the persisted `topup` operation stays claimable through `resumePending`. A watcher forked into a scope that is already closed stops before it asks the mint anything. `TopupHandle` is `{ quote: TopupQuote, result: Effect<TopupReceipt, TopupError> }`; the receipt's `tokenText` encodes the minted proofs, which are stored `available`.

The `lockingKey` is optional, but without it anyone who learns the quote id can mint the top-up once the invoice is paid (NUT-04). See [locked quotes](#locked-quotes-nut-20).

## How it works

1. Quote. `start` requests a bolt11 mint quote, locked to the `lockingKey`'s pubkey when one is given and the mint advertises NUT-20, and persists it as a `pending` `topup` operation before returning the handle. Any invoice you can show is one the package can finish or resume. A draft `description` becomes the invoice's bolt11 description when the mint advertises NUT-04 descriptions; other mints, and a description longer than an invoice holds (639 bytes), get a quote without one. The text is kept on the operation either way: `quote.note` carries it on the handle `start` returns and on one `resumePending` hands out after a restart or on another device.
2. Watch. The quote is polled until the mint reports it paid: every 5 s for its first five minutes, every minute until it is an hour old, then every five minutes. The age counts from the quote's creation, so a quote resumed hours later polls slowly from the start. Transient failures keep the poll alive (the device may be offline); so does a `MintRejected` without a NUT `code`, for example a rate limit. Ten failures in a row end it with the last one's error, and a rejection carrying a `code` (an unknown quote) ends it at once. In a long-lived app, call `resumePending` again after a delay that grows while the mint stays down. When the mint advertises NUT-17 websockets, a subscription runs alongside as a shortcut (re-subscribed with backoff when dropped) but the poll never depends on it, and a push never mints on its own: the claim re-checks the quote over HTTP under the counter lock.
3. Mint under the counter lock. The reserved counter slot is written to the operation's `counter` (synced) and the counter advanced before the outputs are derived, so a resumed attempt re-derives the same outputs. If the mint says the quote was already issued (a lost response), the proofs are reclaimed via NUT-09 from that slot instead of minted twice.
4. Persist. The proofs are stored `available`, then the operation closes `done`.

Expiry is decided only by the mint: a quote it still reports `UNPAID` after `expiresAt` (or 24 h after creation when it sets none) fails with `QuoteExpired` and the operation closes `failed`, unless minting had already reserved a slot.

### `resumePending`

Pending topups outlive the process. `resumePending()` starts watching every `pending` topup that no call in this runtime is working on, even those past their deadline, and returns a handle for each one it started; the shared rules are in [concepts.md](./concepts.md#resuming-interrupted-operations). The handles can omit pending topups: one that `start`, an earlier resume or a running `adopt` is working on gets no handle here.

A runtime has at most one call working on a quote at a time. A topup already watched, by `start` or by an earlier resume, keeps its watcher and gets no new handle; await the handle you already hold. Once a watcher ends (minted, expired, failed, gave up offline, or its scope closed), the next resume watches the topup again. So resuming is safe to call as often as you like, concurrently or while a `start` is running, without bookkeeping of your own: a paid quote is credited by the next resume however long another quote stays unpaid. The guarantee covers one runtime; two runtimes over synced stores (two devices) may both watch a quote.

```ts
import { Effect, Result } from "effect";
import { Topup } from "@linky-fit/linkshu";

const resumeTopups = Effect.scoped(
  Effect.gen(function* () {
    const topup = yield* Topup;
    for (const handle of yield* topup.resumePending()) {
      const outcome = yield* Effect.result(handle.result);
      if (Result.isSuccess(outcome)) {
        console.log("minted", outcome.success.amount, handle.quote.quoteId);
      } else if (outcome.failure._tag === "QuoteExpired") {
        console.log("expired", handle.quote.quoteId);
      } else {
        // MintUnreachable, MintRejected, CounterLockTimeout: still pending,
        // the next resume picks it up.
      }
    }
  }),
);
```

This waits for every handle inside one scope, which suits a script. In a long-lived app, `Scope.provide` the handles into a scope that outlives the call so polling survives UI changes, and close that scope before disposing the runtime. Pass `{ lockingKey }` when any pending topup may be locked (below).

### Locked quotes (NUT-20)

A locked quote can only be minted with the secp256k1 secret it was locked to (`QuoteLockingKey`, 64 hex chars). Pass it as `{ lockingKey }`:

- `start` locks the new quote to the key's pubkey when the mint advertises NUT-20, and records `locked: true` on the operation and the handle's `quote`. A mint without NUT-20 gets an unlocked quote (`locked: false`), so check `quote.locked` if the difference matters to you. Without a key the quote is never locked.
- `resumePending` and `adopt` unlock locked quotes with it. A locked record without the key is a `MintRejected` before any mint call, and the operation stays `pending` for a resume that brings the key.

Use one key the wallet can derive again after a restart, since a pending locked quote is minted on resume. The key reaches the mint call only; nothing in the package persists or logs it. The pubkey it derives is sent to the mint.

### `adopt`: a quote someone else paid

A lightning-address server can create a mint quote for the wallet and pay its invoice. `adopt(draft: PaidQuoteDraft, options?)` mints such a quote without polling: the mint is asked once.

A pending topup already recorded for the quote is minted through the same claim. Otherwise the mint's `UNPAID` answer is a `MintRejected`, and already issued without a local record is `QuoteAlreadyIssued` (another wallet minted it).

`adopt` works on the quote the way a watcher does, from before it reads the record until it returns, so a resume leaves it alone meanwhile. A quote a watcher or another `adopt` in this runtime is working on fails with `QuoteInProgress` before any mint call and leaves the operation as it is: that call finishes it and reports the outcome (the watcher through its handle), and only that call: adopting the quote again once that call minted it fails with `QuoteAlreadyIssued`, not with its receipt.

A claim that finds the quote already issued restores the outputs its record reserved (NUT-09). When the record reserved none, or the restore finds nothing or only proofs the mint reports spent, another wallet minted the quote: `result` and `adopt` fail with `QuoteAlreadyIssued` and the operation closes `failed`. A mint call refused because the quote is already issued stays a `MintRejected` with the operation `pending`, so a lost response is still reclaimed on resume.

## Errors

| Tag                  | Raised by                  | When                                                                          | Operation                                                        |
| -------------------- | -------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `QuoteExpired`       | `result`                   | mint confirms `UNPAID` past the deadline                                      | `failed`; offer a new topup                                      |
| `QuoteAlreadyIssued` | `result`, `adopt`          | mint already issued the quote and none of this wallet's outputs hold it       | `failed`, or none for `adopt` without one; nothing to mint here  |
| `QuoteInProgress`    | `adopt`                    | a watcher or another `adopt` in this runtime is working on the quote          | unchanged; that call finishes it                                 |
| `MintRejected`       | `start`, `result`, `adopt` | unknown quote, unpaid adopted quote, locked quote without key, mint rejection | a locked pending topup stays `pending` for a resume with the key |

`MintUnreachable` (from `result`: keep showing the invoice, the operation stays `pending`) and `CounterLockTimeout` (stays `pending`; resume later) are in [errors.md](./errors.md).

## Related

- [autoswap.md](./autoswap.md): same claim machinery, invoice paid by your own melt
- [lightning-utilities.md](./lightning-utilities.md): LNURL-withdraw against a topup invoice
- [inspector.md](./inspector.md): `QuoteStateChanged` rows show the poll
