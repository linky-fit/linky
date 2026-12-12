# Linky push service

Bun HTTP service delivering Web Push, Android FCM, and Expo push notifications for NIP-17 wraps (`kind: 1059`, watched via `@linky-fit/linkstr`) and recurring payment reminders (`POST /reminders`).

- Auth: `POST /auth/challenge`, then signed proofs for `/subscribe`, `/native/subscribe`, `/unsubscribe`, `/native/unsubscribe`, `/reminders`.
- Status endpoints: `GET /health`, `GET /` (build commit), `GET /vapid-public-key`.
- Security: public HTTPS port-443 endpoints over pinned DNS with no redirects and bounded response/body sizes; logs redact pubkeys, endpoints, tokens, and client IPs.

```bash
bun run --filter @linky-fit/push dev
bun run --filter @linky-fit/push test
```
