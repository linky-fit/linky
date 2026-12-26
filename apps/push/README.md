# Linky push service

Bun HTTP service that sends Web Push (browsers, and Android without Google Play Services through a UnifiedPush distributor), Android FCM and Expo (iOS and Android app) notifications when a push-marked NIP-17 wrap (`kind: 1059`) arrives for a subscribed pubkey. It watches the configured relays through linkstr's `PushInbox` and never decrypts anything. It asks those relays only for wraps addressed to subscribed pubkeys, so each read relay learns which pubkeys have push enabled; subscription changes reach the relay filter within about 10 seconds. Every notification has a fixed body and a title with the recipient's shortened npub, so a device subscribed for several identities can tell them apart. An Expo push carries `mutableContent`, so the iOS app's notification service extension replaces that copy with the decrypted message. An Expo device registered with `device.dataOnly: true` (the Android app) gets each inbox push as data alone and shows the notification itself; reminders stay visible pushes.

A client proves it owns a pubkey by signing a short-lived challenge: `POST /auth/challenge`, then `POST /subscribe` or `POST /native/subscribe` with one proof per pubkey. `/unsubscribe` and `/native/unsubscribe` work the same way. Other endpoints: `GET /vapid-public-key`, `GET /health` and `GET /` (build commit). Subscriptions, native tokens and challenges live in SQLite. A subscription the provider reports as gone (`404`, `410`, VAPID mismatch, unregistered FCM token, Expo `DeviceNotRegistered`) is deleted. The `push_stats` table keeps running totals of deliveries in the `sent` and `failed` rows, one per web or native send attempt, for monitoring.

`POST /reminders` replaces a pubkey's set of recurring-payment reminder times, a minute after the due times of its payments (at most `PUSH_MAX_REMINDERS_PER_PUBKEY`, default 32; an empty array clears them), under a `subscribe` proof. The server stores only the pubkey and the times, never notes, amounts or recipients. Every 15 seconds the dispatcher sends `{ "type": "recurring_reminder", "notifyAtSec": … }` to each web and native subscription of a pubkey whose time has come (web push TTL one hour) and drops reminders more than an hour overdue. It works on up to six reminders at once and removes each one just before sending it, so a crash loses at most those six and never repeats one. A running web app re-sends the set without a due time once that time passes, because it sends the payment itself, so a reminder that does fire means no running app handled it. The service worker always turns it into a nudge to open the app, named by the notes the device keeps for that `notifyAtSec`.

## Run

```bash
bun install
bun run --filter @linky-fit/push dev        # watch mode, reads the committed .env.development
bun run --filter @linky-fit/push start      # once
bun run --filter @linky-fit/push typecheck
```

## Environment

For a deployment, copy `.env.example` and set:

- `PUSH_VAPID_SUBJECT`, `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`: generate with `bunx web-push generate-vapid-keys`
- `PUSH_FIREBASE_SERVICE_ACCOUNT_JSON` for legacy Android FCM clients (`platform: "android"`): a single-line service account JSON. Without it `/native/subscribe` answers `503 native_push_unavailable` for them
- `PUSH_EXPO_ACCESS_TOKEN` for Expo clients (`platform: "expo"`, token `ExponentPushToken[…]`), sent as a bearer token to the Expo Push API; needed only when the Expo project enables Enhanced Push Security. Expo clients can register without either setting

`.env.example` lists the optional settings: port, storage path, relays, CORS origin, challenge TTL, proof age, rate limits and subscription caps.

`PUSH_TRUSTED_PROXY_IPS` is empty by default. Set it to the exact peer IPs of reverse proxies you control, otherwise every client behind the proxy shares one rate-limit bucket. For a trusted peer the server walks `X-Forwarded-For` from right to left and stops at the first untrusted address, so the proxy must append to or replace the header. Behind a host proxy forwarding into Docker, the peer the container sees may be the bridge gateway, not `127.0.0.1`.

Delivery goes only to public HTTPS endpoints on port 443 over pinned DNS, without following redirects, with a bounded body and deadline; a local or private push endpoint is refused. Logs omit client IPs, pubkeys and provider response bodies.

## Docker

```bash
docker build -f apps/push/Dockerfile --build-arg GIT_COMMIT_SHA="$(git rev-parse HEAD)" -t linky-push .
cp apps/push/.env.production.example apps/push/.env.production   # fill in the values
docker run --rm -p 8787:8787 --env-file apps/push/.env.production \
  -e PUSH_STORAGE_PATH=/data/linky-push.sqlite -v linky_push_data:/data linky-push
```

`docker-compose.example.yml` is the same setup as a compose service, with `/data` mounted so SQLite survives upgrades.

## Image and deploy

`.github/workflows/release-push.yml`, run by hand on `main`, releases the push service in three steps: it requires `CI` to have passed on the commit, then the `ghcr.io/linky-fit/linky-push` image tagged `:latest` and `sha-...`, then the deploy. The deploy pulls and restarts only the `push` compose service on `push.linky.fit` over SSH and checks that the pulled image and `/` both report the commit it just built and that `/health` answers. The production compose service uses `ghcr.io/linky-fit/linky-push:latest`; keep that package public so the server can pull without registry credentials.

## TURN credentials

Without `PUSH_TURN_SECRET`, `POST /turn` returns 503 (`turn_unavailable`).
Obtain a fresh `subscribe` challenge from `POST /auth/challenge`, sign it
with [makePushOwnershipProof](../../packages/linkstr/docs/http-auth.md),
then send `{ pubkey, proofs: [{ pubkey, event }] }`
to `POST /turn`. The service verifies and consumes the challenge without
creating a subscription. It limits requests per client IP and per verified
pubkey using the auth rate settings. The uncached response contains a
`username` (expiry in Unix seconds and a random UUID separated by a colon)
and `credential` (base64 HMAC-SHA1 of that username), valid for one hour.

### Configure coturn

1. Point `turn.linky.fit` directly at the coturn host, bypassing HTTP proxies.
   Keep both hosts' clocks synchronized. Behind NAT, set
   `external-ip=PUBLIC/PRIVATE` and preserve port numbers when forwarding.
2. Allow 3478/UDP and 3478/TCP for TURN, 5349/TCP for TURN over TLS and
   49152–65535/UDP both ways for relay traffic. Match the relay range to
   coturn's `min-port` and `max-port`. Set `realm=turn.linky.fit`, `cert` and
   `pkey` in [turnserver.conf](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf).
   Use a trusted full certificate chain and automate renewal.
3. Enable `use-auth-secret` and generate a random secret with
   `openssl rand -hex 32`. Put the same value in coturn's `static-auth-secret`
   and push's `PUSH_TURN_SECRET`. Keep it out of clients, logs and git.
   Restart both services after rotation.
4. Deny loopback, private, link-local, metadata and multicast destinations
   for IPv4 and IPv6 with coturn peer rules and the host firewall. Allow
   public relay-to-relay traffic. Set allocation and bandwidth limits
   (`user-quota`, `total-quota`, `bps-capacity`) and monitor usage.

## Native call wakes

Android uses high-priority, data-only Expo pushes that expire with the
invitation. For iOS configure an APNs signing key for the app's team.
Set `PUSH_APNS_KEY` to the .p8 contents (literal `\n` is accepted),
`PUSH_APNS_KEY_ID` and `PUSH_APNS_TEAM_ID`. Allow outbound HTTP/2 on TCP 443
to Apple. Each iOS registration may supply `device.calls.apns` with a
`bundle` of `fit.linky.app` or `fit.linky.expo.dev` and a boolean `sandbox`
matching the signed aps-environment entitlement. Omit `apns` on Android and whenever
there is no VoIP token. The service appends `.voip`.
Use a signing key authorized for the topics and environments you serve.
Registrations without a route use `PUSH_APNS_BUNDLE_ID` (default
`fit.linky.app`) and `PUSH_APNS_SANDBOX` (`1` for development).
APNs acceptance confirms only Apple's receipt. Check rejection logs for
topic, environment and provider errors. Never ship the signing key
in the app. Without this configuration iOS foreground calls can still work.

A signed single-owner Expo `/native/subscribe` can include `device.calls`
with up to 800 `digests` (SHA-256 of each wake key's bytes) and the iOS
`voipToken` (null for Android with `dataOnly: true`). Replacing the
subscription clears the previous set and unsubscribing removes it.

`POST /call` takes `{ key, callId, wrapId, expiresAt }`. The directional
bearer key and invitation gift wrap id are each 32 bytes in lowercase hex.
Use a UUID v4 and an expiry in Unix seconds within the next minute. Only
a key matching a registered digest can wake a device. A valid request
returns 202 even when no device matches. The service deduplicates by digest
and call id and rate limits requests. Keep keys and device tokens out of logs.

## Roll out call support

1. Keep the existing SQLite volume and push settings. The service adds the
   `call_devices` and `call_apns` tables on startup. Existing subscriptions need no changes.
   TURN and APNs can be enabled independently. Check `PUSH_CORS_ORIGIN`
   and `PUSH_TRUSTED_PROXY_IPS` before releasing.
2. Run the [push release](#image-and-deploy) after CI passes on `main`.
   Check the commit at `/` and health at `/health`. With TURN enabled,
   verify a signed request returns 200 and replaying it returns 401.
   Use fresh credentials to test relay allocations from two networks over
   UDP, TCP and TLS.
3. With test devices registered, verify background ringing on Android and
   iOS, then repeat the same call id and confirm only one wake arrives.
   Remove the digest and verify a new call no longer rings. Check delivery
   on the devices because 202 alone does not confirm delivery.

For Linky account deletion, POST `{ pubkey, proofs: [proof] }` to `/unsubscribe-all` with a fresh `unsubscribe` challenge. This removes that identity's web and native registrations, reminders and challenges together. Shared endpoints keep their other identities. A subsequent registration can subscribe again.
