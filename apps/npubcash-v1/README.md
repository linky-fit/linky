# npub.cash v1 compatibility service

Temporary Bun service serving `npub.linky.fit/api/v1/*` alongside upstream npubcash-server v3 (#694). Shares v3's Postgres DB and owns `v1_claims`.

- Worker polls every `NPUBCASH_V1_WORKER_INTERVAL_MS` (5 s) to resume `minting` claims (NUT-09 restore first), mint `PAID` unlocked `sat` v3 quotes with HMAC-derived outputs from `NPUBCASH_V1_SEED`, and settle `unpaid` username fee claims.
- Endpoints (NIP-98 against `X-Forwarded-Proto` + `Host` + path): `GET /api/v1/claim`, `GET /api/v1/info`, `PUT /api/v1/info/mint`, `PUT /api/v1/info/username`, `GET /health`.
- Cutover CLI (`cutover.js <plan|audit|apply>`) copies the fork DB (`NPUBCASH_FORK_DATABASE_URL`) into v3 once.

```bash
bun run --filter @linky-fit/npubcash-v1 dev
bun run --filter @linky-fit/npubcash-v1 test
bun run --filter @linky-fit/npubcash-v1 cutover plan
```
