# @linky-fit/linkshu guide

Exported types and doc comments are the reference; this guide covers wiring, operation order, guarantees, and error recovery.

## Setup & runtime

Provide a 64-byte `Bip39Seed` (`Bip39Seed.make(bytes)`); the package never sees the mnemonic.

- **One-shot**: `runLinkshu({ bip39Seed, keyValueStore?, proofStore?, operationStore?, inspector? }, effect)` — defaults to in-memory stores.
- **Long-lived**: `ManagedRuntime.make(linkshuServices(config))` — compose once, run operations on it, and `await runtime.dispose()` on teardown. Pass `inspector: Inspector.live` to observe `LinkshuInspectorEvent`s (always redacted: no token text, proofs, invoices, or secrets).

### Ports (pluggable storage)

- **`KeyValueStore`**: per-device KV + expiring leases (`tryAcquireLease` / `renewLease` / `releaseLease`) shared across tabs/workers sharing the seed. Holds deterministic counters, restore cursors, lost-swap guards, fee-probe cache, and seen mints/keysets.
- **`ProofStore`**: atomic `write({ insert?, update? })` + queries (`loadUnspent`, `findBySecrets`, `findByOperation`, `findOldestByKeysets`). Never deletes rows: `spent` proofs stay for dedup and keyset-ownership checks (rejecting impostor mints claiming another mint's keyset).
- **`OperationStore`**: `insert`, `update`, `loadAll`. Ids derive deterministically via `operationKeyOf` / `deriveStoreId`.

## Proof & operation lifecycle

- **Proof states**: `available` (spendable, `operationId: null`), `held` (in-flight `melt` or open `envelope`), `handedOut` (encoded in a `send`/`envelope`), `externalized` (handed off outside app), `spent` (terminal, mint-confirmed). `Tokens.balances` sums `available` only; `spendable` is the largest single-mint balance.
- **Operation kinds**: `melt` (`pending → paid|unpaid|failed`), `topup`/`autoswap` (`pending → done|failed`), `send` (`issued|pending|externalized → done|returned`), `receive` (`pending → done|failed`, reopened on retry), `deferredReceive` (`pending → done|failed`), `envelope` (`pending → issued → done|returned`).
- **Leases & counters**: secrets derive via NUT-13 per `(mint, unit, keyset)` (envelopes derive from `seed + key` only). Lock order is always receive/envelope lease → counter lease (never deadlocks). Counters never move backwards; spend swaps record inputs and planned output slots in KV before sending so lost responses reclaim via NUT-07 + NUT-09 on the next spend.

## Services & call order

1. **Startup resumers** (never fail, safe to overlap): call `Receive.resumeDeferred()`, `Melt.resumePending`, `Autoswap.resumePendingClaims`, and `Topup.resumePending({ lockingKey }?)` (inside a long-lived `Scope`).
2. **`Receive`**: checks NUT-07 (deferring fresh tokens as `deferredReceive` if mint is unreachable), verifies P2PK lock (`{ unlockingKey }`), writes `pending` with reserved counter slot, swaps deterministically, stores `available`, closes `done`/`failed`. Retrying an interrupted receive restores its slot via NUT-09 before failing `TokenAlreadySpent`. For a replay of a completed receive, `TokenAlreadyKnown.receivedAmount` gives the net amount when all input keysets are available. Never credit the face value when the net amount is unknown.
3. **`Send`**: `planSendMint` / `rankSendMints` pick a mint without moving funds. `Send.send(SendDraft)` NUT-07 filters `available` proofs, swaps exact amount (optional `lockTo` P2PK / `includeRecipientFee`), writes `send` op, and atomically books `handedOut` outputs, `available` change, and `spent` inputs.
4. **`Melt`**: `quote` → optional `cost` → `melt(MeltDraft)` (or `meltEnvelope(EnvelopeMeltDraft)`). Holds inputs under `pending` melt, reserves NUT-08 blank outputs before sending, settles `paid` (reclaiming change via NUT-09 if needed) or `unpaid`/`failed` (returning inputs). Unresolved/grace-window failures fail `PaymentPending`; `resumePending` settles them and cleans up late-synced inputs.
5. **`Topup`**: `start(TopupDraft, { lockingKey }?)` creates a bolt11 quote (NUT-20 locked when supported), returns `{ quote, result }` in a `Scope` (polls `5s → 60s → 5m` + optional NUT-17 websocket), reserves counter before minting, and reclaims `ISSUED` quotes via NUT-09. `adopt(PaidQuoteDraft, { lockingKey }?)` claims an externally paid quote once without polling.
6. **`Autoswap`**: `planMintMove` / `mintMoveCovers` plan cross-mint moves; `estimate(draft, { exact: true })` prices exact NUT-02 + Lightning fees; `claim(AutoswapDraft)` melts at `sourceMint` (capping at `maxFromSource` if set, stepping down up to 4 times on sweep shortfall) and claims at `targetMint`.
7. **`Envelope`**: deterministic seed+key funding across devices. `open` probes via NUT-09 before swapping so a key funds at most once (`created` | `adopted`), `state` checks NUT-07, `send` marks `handedOut`/`issued` (idempotent), `release` swaps unspent proofs back to `available`, and `Melt.meltEnvelope` pays an invoice directly from the envelope.
8. **`Tokens` & `Validation`**: `Tokens` reads `balances` / `transfers` / `operations` / `snapshot`, transitions sends (`markIssued`, `markExternalized`, `forget`, `returnToWallet`, bulk `reclaim`), and imports (`importProofs`, `importOperation`, `adoptToken`, `ingestLegacyRows`). `Validation` runs read-only/mark-spent NUT-07 checks (`checkAll`, `checkIssued`, `checkTransfer`, `inspectProofStates`).
9. **`Restore`, `Mints`, `FeeProbe`**: `Restore.restore` / `restoreAndReclaim` scan sat keysets via NUT-09 with monotonic cursors (`wipeSeedBoundState` resets seed-bound KV keys on seed change); `Mints` provides `info`, `fetchInfo`, `knownMints`, `addKnownMint`, `removeKnownMint`; `FeeProbe.probeLightningFee` caches 24 h Lightning melt-fee reserve probes.

## Error recovery

Proofs turn `spent` only on definitive mint word (NUT-07 or code 11001). Transient failures (`MintUnreachable`, `CounterLockTimeout`, `ReceiveDeferred`, `PaymentPending`, `EnvelopeBusy`) never drop funds — retry or run the matching resumer. Definitive failures (`MintRejected`, `TokenAlreadySpent`, `TokenAlreadyKnown`, `TokenLocked`, `InsufficientFunds`, `AmountConsumedByFee`, `MaxTotalExceeded`, `QuoteExpired`, `QuoteAlreadyIssued`, `PaymentFailed`) require user/caller action.

## Pure utilities & subpaths

- **Token codec** (`.`, total — returns `null` on bad input): `extractTokenText`, `normalizeTokenText`, `parseTokenText`, `decodeTokenText`, `tokenProofSecrets`, `encodeToken`.
- **Lightning & LNURL** (`.`): BOLT11 parsing/validation (`parseBolt11AmountMsat`, `getLightningInvoicePreview`, `getPayableLightningInvoice`, `buildPaymentAmountAttempts`, `buildPaymentFailureAmountAttempts`), HTTPS-only LNURL-pay/withdraw/auth (`fetchLnurlPayPreview`, `fetchLnurlInvoiceForTarget`, `fetchLnurlWithdrawPreview`, `redeemLnurlWithdraw`, `parseLnurlAuthTarget`, `submitLnurlAuth`), and `fetchFiatRates`.
- **`@linky-fit/linkshu/lightning-address`**: dependency-free lightning address parsing (`isLightningAddress`, `splitLightningAddress`, `getLightningAddressRequestUrl`, `stripLightningPrefix`).
- **`@linky-fit/linkshu/payment-request`**: NUT-18 `creqA` / NUT-26 `creqb` encode/decode, payload JSON, BIP-321 URI helpers, and HTTPS-enforced `postPaymentRequestPayload`.
