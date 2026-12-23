# npub.cash v1 compatibility service

Temporary Bun service that keeps old Linky apps working once `npub.linky.fit` runs unmodified upstream npubcash-server v3 (phase 1 of [#694](https://github.com/linky-fit/linky/issues/694)). The proxy sends `npub.linky.fit/api/v1/*` here and everything else to v3. It shares v3's Postgres database; it owns `v1_claims`, `linky_retired` and `linky_delete_events`.

While it runs, Linky infrastructure holds proofs for users, against the usual rule that quote ids and proofs go straight from the wallet to the mint. That ends when release N moves every account to v2 and this service shuts down (phase 4).

## Worker

Every `NPUBCASH_V1_WORKER_INTERVAL_MS` (5 s) it:

1. resumes every `minting` claim: restores its outputs with NUT-09, and mints again only while the mint reports the quote `PAID`;
2. takes up to 20 of v3's `PAID`, unlocked `sat` quotes with no claim, soonest expiry first, inserts a `minting` claim and mints it on the quote's own mint;
3. checks at most one outstanding username fee older than a day, oldest due first. The buyer's confirmation checks immediately, even when background checks have stopped.

The worker reserves each fee for an hour before contacting the mint, so a failed request or restart cannot cause an immediate retry. A paid fee is minted. For an unpaid fee, it reads the quote expiry or falls back to the BOLT11 invoice expiry. A future expiry schedules one more check an hour after expiry. Otherwise the worker clears `next_fee_check_at` and keeps the claim available for confirmation.

Each output's secret and blinding factor come from `NPUBCASH_V1_SEED` with separate HMAC domains over `mint_url`, `quote_id` and the output index, with no keyset id, so a keyset rotation cannot strand them. A crash between the mint call and the database write therefore loses nothing: the next tick restores the same outputs. The proofs and v3's `ISSUED` state are written in one transaction.

A claim ends as `ready` (holds proofs), `spent`, `issued_elsewhere` (the mint reports `ISSUED` and a restore finds nothing) or `expired` (the mint refused a paid quote past its expiry with error 20007; it keeps its outputs for a manual retry). On a mint without NUT-09 the worker still mints, but a crash mid-mint loses that claim.

## Endpoints

All take NIP-98 checked against `X-Forwarded-Proto` + `Host` + path, as the fork did; the signed payload hash is not checked.

- `GET /api/v1/claim` returns the caller's unspent proofs (NUT-07), one token per mint, in the fork's `{error:false,data:{token,tokens,count}}` shape. It calls no mint other than NUT-07. A claim becomes `spent` only when the mint reports all its proofs spent.
- `GET /api/v1/info` returns `username`, `npub` and `mintUrl`, falling back to `NPUBCASH_V1_MINT_URL` for a caller with no account.
- `PUT /api/v1/info/mint` stores the default mint in v3's `l_users`.
- `PUT /api/v1/info/username` runs the fork's two-step purchase. Without `paymentToken` it creates a fee quote at `NPUBCASH_V1_MINT_URL` (5,000 sat, `satoshi` 1,000,000), stores an `unpaid` claim owned by `NPUBCASH_V1_OPERATOR_PUBKEY` and answers `402` with the invoice and a JWT. With it, it verifies the JWT (caller, name and price must match), mints the fee inline and sets the name only once the fee claim holds proofs. Error messages are the fork's, because old apps match them.

`GET /health` checks the database and reports the build commit.

## Account deletion

Deploy v3's PostgreSQL schema first, then this service with permission to create triggers on `l_users` and `mint_quotes` (PostgreSQL 14+, default READ COMMITTED). Leave upstream username sales disabled (unset `USERNAME_COST` and `USERNAME_MINT`). The upstream purchase path can redeem a fee before discovering a rejected write. Route DELETE and OPTIONS under `/api/v1/` here, preserving Authorization and setting the canonical Host and X-Forwarded-Proto at the trusted proxy. Check the separate push `/unsubscribe-all` rollout before releasing clients and site copy. Keep the deletion route and database guards when retiring v1 claims. Never restore an old mapping over the retirement records.

Both deletion screens sign a bodyless `DELETE /api/v1/address` with the derived identity, before marking the account or clearing local data. Only the NIP-98 signer is targeted. The service consumes the signed event id once, including on 409. It removes ids on the next deletion after two minutes (the signature window is under 60 seconds either side of server time). Retry with a fresh signature in a later second, including after a lost response. An old client that never calls this endpoint cannot retire an address. Finish deletion with the updated app and the original seed.

- The service checks ready proofs with their mint (NUT-07) before deciding. A 409 leaves the address and wallet accessible. Wait for unpaid invoices to expire and be reconciled, collect payments in Linky, empty the wallet and retry. A stuck quote or paid-but-expired claim needs reconciliation. In particular, v3 stops polling at PAID. Linky does not enable quote locking, but a locked quote claimed outside Linky can still show PAID and block deletion. Verify issuance with the mint before reconciling it. Never discard it based on time alone.
- On 200 the service deletes the signer's `l_users` row, including name and mint settings, deletes spent claims, and unlinks the recipient and clears zap requests on issued quotes. Invoice verification still works. Expired quotes can turn paid, and an `issued_elsewhere` claim can still receive proofs from a concurrent mint. Those records retain their owner for recovery. There is no scheduled purge. Claim access still requires the original key. A late payment may need manual recovery after Linky closes.
- Separate permanent hashes of the normalized name and public key prevent reuse. Treat them as identifying data. The guards serialize deletion with both servers' writes and reject stale registrations and invoice inserts. Linky's site forwards both LNURL hops to v3. A deleted name no longer resolves, though cached profile lookups can lag. An npub encodes a key, so v3 can still return metadata and contact a mint, but its callback cannot return an invoice without inserting a quote. Recheck that ordering on every upstream upgrade. No third-party address, push data or Fazole wallet data is changed by this endpoint.

## Environment

See `.env.example`. `NPUBCASH_V1_SEED` must be backed up like a wallet seed and kept until `v1_claims` is empty. `NPUBCASH_V1_JWT_SECRET` and `NPUBCASH_V1_MINT_URL` are the fork's `JWT_SECRET` and `MINTURL`, verbatim, so payment tokens and fees the fork issued still match.

## Cutover

`cutover.js`, built into the image next to `index.js`, copies the fork's database into v3's once (phase 2 of #694):

- `l_users` into v3's `l_users`, names lowercased; a user without a mint gets `NPUBCASH_V1_MINT_URL`.
- Unfulfilled `l_transactions` into `mint_quotes` as `UNPAID`, owner mapped from the npub or name to a hex pubkey. `expires_at` is a day past the invoice's expiry: v3 checks an expired `UNPAID` quote once more before giving up, and nobody can pay an expired invoice.
- `ready` and `inflight` `l_claims_3` rows into `ready` claims, one per transaction, keyed by its quote id (`fork:<transaction>` without one, `fork-claim:<id>` without a transaction). `spent` rows are skipped: since its migration `1794043600000_reoffer-unconfirmed-claims` the fork sets it only when the mint reports the proofs spent, and `plan` reports a fork database without that migration.
- `l_service_revenue_claims` into `ready` claims owned by `NPUBCASH_V1_OPERATOR_PUBKEY` at `NPUBCASH_V1_MINT_URL`, one per quote, so fork-issued payment tokens whose fee was collected still set their name.

Proofs keep only `id`, `amount`, `secret` and `C`.

Modes:

- `plan` prints what `apply` would copy and every problem (fork migration missing, unresolved owner, name v3 rejects, name clash, unreadable invoice or mint URL, amount differing from the invoice, unknown claim status). Read-only.
- `audit` runs `plan`, then asks the mints for each quote's state, the unspent value of the imported proofs, and whether their keysets are still listed. A quote counts as lost only when the mint issued it and the fork holds no proofs for it. Read-only.
- `apply` writes everything in one transaction. It refuses when the plan has problems, when anything else holds a connection to either database, or when v3's database already holds users, quotes or claims. An idle connection pool may hold no connection, so stop the fork, v3 and this service containers first. v3 and this service must each have started once on the new database, so their tables exist.

It loads this service's configuration, plus `NPUBCASH_FORK_DATABASE_URL`:

```bash
docker compose run --rm --no-deps -e NPUBCASH_FORK_DATABASE_URL=postgres://… npubcash-v1 bun /app/cutover.js plan
bun run --filter @linky-fit/npubcash-v1 cutover plan   # from a checkout
```

## Run and test

```bash
bun run --filter @linky-fit/npubcash-v1 dev     # needs the env above
bun run --filter @linky-fit/npubcash-v1 test    # unit tests
docker compose -f docker-compose.dev.yml up -d --wait cashu-mint
NPUBCASH_V1_TEST_DATABASE_URL=postgres://... bun run --filter @linky-fit/npubcash-v1 test:integration
```

The integration tests create and drop their own databases on that Postgres server. The service tests also need the dev-stack nutshell mint; the cutover tests need only Postgres.

```bash
docker build -f apps/npubcash-v1/Dockerfile --build-arg GIT_COMMIT_SHA="$(git rev-parse HEAD)" -t linky-npubcash-v1 .
```
