# Concepts

What goes into a linkshu call, what comes out, how proofs and operations move, how failures are classified, and how an interrupted operation is finished. The other guides link here instead of repeating it.

## Drafts in, receipts out

Every operation takes a draft (`ReceiveDraft`, `SendDraft`, `MeltDraft`, `TopupDraft`, …) and returns a receipt or report (`ReceiveReceipt`, `SendReceipt`, `MeltReceipt`, `ValidationReport`, …). Both are `Schema.Class` values over branded primitives. The currency of the API is token text (`cashuA…`/`cashuB…`), never proof lists.

A receipt resolves only after the funds it describes are persisted. Change, remainders, and recovered proofs are `available` in the inventory before you see it.

## Branded primitives

Each primitive is an effect `Schema` with a brand, so a plain `string` or `number` does not type-check where one is expected. The constraints the declarations do not show: `MintUrl` is an http(s) url with a host and no trailing slash (build it with `parseMintUrl(raw)`, which trims and strips slashes and returns `MintUrl | null`; two spellings of one mint would fork its counters); `TokenText` starts with `cashu`; `Bolt11Invoice` starts with `ln`; `PaymentPreimage` is 32 bytes in hex; `Amount` is a positive integer and `NonNegativeAmount` allows zero; `KeysetId` is even-length hex; `Bip39Seed` is exactly 64 bytes. `X.make(value)` throws on invalid input, `Schema.decodeUnknownOption(X)(value)` returns an `Option`, and `Schema.decodeUnknownSync(SendDraft)(plainObject)` decodes a whole draft at once.

## Proofs and operations

The wallet is an inventory. The `ProofStore` holds one `StoredProof` per proof; the `OperationStore` holds one `StoredOperation` per operation. The package decides every `state` and `status`; the platform only persists them. Nothing in the package deletes a proof or an operation. Decisions read the working set, the proofs not yet `spent`; spent proofs are looked up by secret or by operation where dedup or a transfer needs them ([ports.md](./ports.md#proofstore)).

### Proof states

| State          | Meaning                                                                                                                                                                                                                                                              | Balance? |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `available`    | Owned and spendable; `operationId` is null                                                                                                                                                                                                                           | yes      |
| `held`         | Input of an in-flight melt, or reserved by an open envelope; `operationId` names the `melt` or `envelope`. A null `operationId` means the holder has not synced to this device yet; the proof stays out of balance, and an envelope found here takes its proofs back | no       |
| `handedOut`    | Encoded into a token someone else may claim; `operationId` names the `send` or `envelope`                                                                                                                                                                            | no       |
| `externalized` | Handed off outside the app entirely; `operationId` names the `send`                                                                                                                                                                                                  | no       |
| `spent`        | Terminal: the mint reported it spent or the user discarded it. Never deleted, so restore and re-ingest dedup against it and its keyset stays bound to its mint                                                                                                       | no       |

`Tokens.balances` sums `available` proofs only. `spendable` is the largest single-mint balance, because cashu cannot spend across mints in one operation.

### Operation kinds and statuses

| Kind                | Statuses                                                         | What it records                                                                                                                                                                                                                                          |
| ------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `melt`              | `pending` → `paid` \| `unpaid` \| `failed`                       | Quote, invoice, `feeReserve`, `inputsTotal`, blank-output `counter`; its inputs are the proofs `held` under it; `tokenText` of the envelope it pays from                                                                                                 |
| `topup`, `autoswap` | `pending` → `done` \| `failed`                                   | Quote, invoice, reserved `counter`; `locked` for NUT-20 topups, `sourceMint` for autoswaps                                                                                                                                                               |
| `send`              | `issued` \| `pending` \| `externalized` → `done` \| `returned`   | `tokenText` of the handed-out token; its proofs are `handedOut`/`externalized` under it                                                                                                                                                                  |
| `receive`           | `pending` → `done` \| `failed` (a retry reopens it as `pending`) | `tokenText` of the accepted text, for dedup; the latest swap's `keysetId` and `counter`; a failure's serialized error                                                                                                                                    |
| `deferredReceive`   | `pending` → `done` \| `failed`                                   | `tokenText` of a fresh token whose mint could not be loaded, refreshed or asked; `done` once received here or elsewhere, handed to its `receive`, or discarded (`Tokens.forget`); `failed` (with the error) when spent, eaten by the fee, or undecodable |
| `envelope`          | `pending` → `issued` → `done` \| `returned`                      | `tokenText` naming its proofs, `keysetId` they were signed on; its proofs are `held` (open) or `handedOut` (sent) under it ([envelope.md](./envelope.md))                                                                                                |

`Tokens.transfers` is the `send`/`receive` view (`TokenTransfer`). The quote kinds are what the resumers finish after a crash (below); `deferredReceive` is what `Receive.resumeDeferred` retries and `Tokens.forget` discards.

### Who moves what

`Receive` first asks the mint (NUT-07) whether the token's proofs are spent and writes nothing if one is; a fresh token whose mint does not load or answer is kept as a `deferredReceive` instead. Otherwise it inserts a `pending` receive, records the swap's output slot on it, swaps at the mint, stores the fresh proofs `available`, and closes the receive `done` or `failed` (with the serialized error, so the same text can be retried). Receiving the text of an unfinished receive resumes it from that slot. `Send` stores a `send`, then in one write its proofs `handedOut` under it, the change `available` and the consumed inputs `spent`. `Melt` stores its inputs `held` under a `pending` melt and settles them from the mint's answer; an envelope's proofs among them go back to the envelope when the melt does not pay. `Envelope` stores an envelope's proofs `held` under its `envelope` operation, hands them out with `send`, and swaps them back into the balance with `release`. `Topup`, `Autoswap`, and `Restore` store `available` proofs. Every spend first asks the mint (NUT-07) about the `available` proofs at that mint, marks the `SPENT` ones `spent`, and offers only the confirmed `UNSPENT` ones. `Tokens` holds the transfer transitions you call from UI actions (`markIssued`, `markExternalized`, `forget`, `returnToWallet`); `Validation` marks spent proofs and closes claimed sends.

## Deterministic counters and the lease

Proof secrets derive from the seed and a per-(mint, unit, keyset) counter (NUT-13); only an envelope's derive from the seed and its key instead. Two contexts (tabs, a service worker, two CLI processes) advancing one counter at once would derive the same secrets and collide at the mint. So every context on a device that uses the seed shares one durable `KeyValueStore`; the package serializes counter use through a lease in that store, renewed for as long as the operation holding it runs, and recovers from collisions itself. If it cannot get the lease in time, the operation fails with `CounterLockTimeout` before deriving anything.

For a new output range, the wallet checks operations already on the device for a higher position at the same mint, unit and keyset. It verifies up to eight leading candidates against stored proofs derived from the current seed, including spent proofs. A quote reserves a known range. A receive records only its first slot, so a later swap may still collide with the rest of its outputs. A send or envelope records the next counter after the swap, including fresh change. Locked and envelope outputs themselves supply no hint.

The wallet never waits for sync or asks the mint for a hint. Missing, stale or incomplete data leaves the usual bounded collision retries in place. If another device is far ahead, let its operations and proofs sync or run [restore](./restore.md) before retrying. An interrupted operation still recovers from its own recorded slots.

An envelope has a lease of its own, per mint and key: `Envelope.open`, `Envelope.send`, `Envelope.release` and `Melt.meltEnvelope` take it before any counter lease, and waiting 15 s for it fails with `EnvelopeBusy` ([envelope.md](./envelope.md)).

Receives also take turns per mint, through a receive lease in the same store: wallets loaded before and after a keyset rotation bind different keysets, so the counter lease alone would let two contexts receive one token at once. The order is fixed: a receive takes the mint's receive lease first and the counter lease second, and nothing waits for a receive lease while it holds a counter lease, so the two never deadlock. Waiting 30 s for a receive lease fails with `CounterLockTimeout`, its `keysetId` null.

Counters never move backwards and over-advance on ambiguity (blank outputs, collisions): a gap costs a restore scan, a reuse costs a mint rejection loop. The counter slot a quote attempt reserved is also written onto the operation (`counter`), which syncs, so a resume on another device re-derives the same outputs instead of burning a second block. A spend swap (send, melt funding, envelope funding) records its exact inputs and the slots and amounts of its counter outputs in the `KeyValueStore` before the request leaves. A success drops the record; a cashu error from the mint (a cashu-ts retry can return one after the first request ran) settles it at once as below. Any other failure, an unread answer included, may precede a request still queued at the mint, so the next spend from that mint and keyset settles the record first. The mint runs a swap atomically, so the swap ran only if every input is now spent; the outputs are then restored (NUT-09) from exactly the recorded slots and stored `available` (those the store lacks and the mint reports unspent) in the same write that marks the inputs `spent`. Slots holding signatures of other amounts were signed for another device on the seed and are left alone. An input reported unspent means the swap never ran (a running swap reports its inputs pending), and the record is dropped; a request that reaches the mint only after that leaves its outputs to a manual [restore](./restore.md). An input reported pending or not answered keeps the record; spends go on meanwhile, but their own swaps are not recorded until it is settled. A mint that cannot be reached fails the spend with `MintUnreachable`; one that refuses the restore leaves the outputs to a manual [restore](./restore.md). A swap identical to the recorded one (same inputs, slots and amounts) that another device sent before syncing cannot be told apart from this device's.

## Error classification

Apart from an explicit [balance discard](./tokens.md#discarding-an-unavailable-mints-balance), a proof is marked `spent` only on the mint's definitive word (NUT-07, or code 11001), and an operation is closed `failed` only on a definitive rejection. A receive is the exception: any failed swap closes it `failed`, a transient one included, so that receiving its text again retries it. A transient failure never changes a proof's state.

| Raw failure                                    | Classified as        | Kind       |
| ---------------------------------------------- | -------------------- | ---------- |
| Mint protocol error (NUT error code), HTTP 4xx | `MintRejected`       | definitive |
| HTTP 5xx, fetch/network error, abort, timeout  | `MintUnreachable`    | transient  |
| Lease not acquired                             | `CounterLockTimeout` | transient  |

A receive is stricter: an HTTP answer without a NUT code is definitive only when the mint itself refuses with it (400, 404, 405, 410, 413, 422, 501). A 429 or 403 from its proxy, or a 200 whose body broke off, is `MintUnreachable`, because the token may still be good or already swapped.

A mint answer that never arrived is not a guess either: `Validation` changes only proofs the mint answered about, and a melt whose response was lost becomes `PaymentPending`, not a failure. [errors.md](./errors.md) lists every error.

## Resuming interrupted operations

`melt`, `topup`, and `autoswap` persist their operation before the network call that could strand funds, so a crash, a closed tab, or a lost response leaves a `pending` record that is finished later, on any device that syncs the stores. Nothing looks at those records until you run the resumer: `Melt.resumePending` (one `MeltResumeResult` per melt with `held` inputs), `Topup.resumePending()` (one scoped `TopupHandle` per topup it starts watching), `Autoswap.resumePendingClaims` (one `AutoswapClaimResult` per swap it works on).

Rules shared by all three:

- Run them once when your runtime comes up and again whenever connectivity returns or the app comes back to the foreground. Running one over the same record twice is safe, also while an earlier run, a `Topup.start` or an `Autoswap.claim` is still working: within one runtime, a topup or autoswap some call is already working on is left to it, so no two calls ask the mint to mint the same quote.
- They never fail. A mint that cannot be reached shows up in the per-record result and the record stays `pending`.
- Only the mint's own answer retires a record. Local quote expiry is never an unlock deadline: a quote past `expiresAt` that the mint still reports pending stays pending, because the payment may yet settle. A quote without a mint-stated expiry gets a 24 h deadline, after which a mint-confirmed `UNPAID` closes it.
- Resumed minting reuses the counter slot recorded on the operation, so an interrupted claim never mints twice; a quote the mint already issued is reclaimed via NUT-09.

Each operation guide states what its resumer does per mint answer.

`Receive.resumeDeferred` follows the first two rules for tokens kept because their mint could not be used ([receive.md](./receive.md#deferred-receives)): one `DeferredReceiveResult` per deferral, which stays `pending` until the mint answers. It also finishes the receives this device started ([receive.md](./receive.md#resuming-an-unfinished-receive)).

## Effect specifics

Services are classes you `yield*` (`Receive`, `Tokens`, `KeyValueStore`, ...). `linkshuServices(config)` is the one Layer you need. Run with `runLinkshu` (one-shot) or `ManagedRuntime.runPromise` (long-lived). Typed failures are handled with `Effect.result`, `Effect.catchTag`, and `Effect.catchTags`; bugs (a throw inside `Effect.sync`, `Amount.make(-1)`) are defects that reject the promise and are not in `E`. Effects that need `Scope.Scope` (`Topup.start`, `Topup.resumePending`) run under `Effect.scoped`, or `Scope.provide` into a scope you own so polling outlives the call.
