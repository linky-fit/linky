# fazole.fit app

Payment terminal PWA for Czech merchants: bank transfers (SPD QR), Lightning and Cashu, built on `@linky-fit/linksync` (Evolu), `@linky-fit/linkstr` (Nostr), and `@linky-fit/linkshu` (Cashu). Czech and English, dark only.

## Develop

```bash
bun install
docker compose -f docker-compose.dev.yml up -d --wait   # Nostr :7777, Evolu :4001, mint :3338
bun run fazole:dev                                      # http://localhost:5280
```

`bun run fazole:dev:prod` runs against production relays and mint (`https://cashu.cz`). `bun run --filter @linky-fit/fazole-app test` runs unit tests (and local mint e2e when the mint answers). MONETA bank confirmation proxies `/api/moneta/*` via `vite.config.ts` in dev and `api/moneta.ts` on Vercel.
