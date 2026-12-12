# @linky-fit/linkauth guide

## Protocol & threat model

A login assertion is one signed Nostr event (`authTemplate({ audience, nonce })`): `kind: 24139` (`LINKAUTH_KIND`), exact tags `["linky", "auth"]`, `["audience", <origin>]`, `["nonce", <nonce>]`, `content: "Log in to <origin>"`, `created_at` set by signer. `normalizeAudience` allows `https:` or loopback `http:` (`localhost`, `127.0.0.1`, `[::1]`) with no credentials/path; `isNonce` accepts 22–128 base64url chars (`createNonce` outputs 32 random bytes).

- **Same-device** (`#linkauth?o=<origin>&n=<nonce>&cb=<callback>`): signer validates the domain document, checks `cb` is listed, and returns `#linkauth=<base64url JSON>` or `#linkauth_error=denied` in the fragment.
- **Cross-device QR** (`#linkauth?o=<origin>&n=<nonce>`): signer publishes a kind `1059` (`LINKAUTH_WRAP_KIND`) throwaway wrap tagged `["p", doc.pubkey]`, `["x", sha256(nonce)]`, `["expiration", created_at + 600]`, NIP-44 encrypted to `doc.pubkey`.
- **NIP-46 fallback** (`nostrconnect://` with `perms=sign_event:24139`, kind `24133`): unverified site claims; open only on explicit user choice.
- **Security**: consume nonces once server-side; discard assertions after verification; call `clearCallback()` immediately; prefer `openUrl` over QR/NIP-46 (cross-device channels carry fixation risk). Linky signers refuse NIP-46 for origins publishing a domain document.

## Domain document (`@linky-fit/linkauth` & `/server`)

Serve `GET <origin>/.well-known/linkauth.json` (`DOMAIN_DOCUMENT_PATH`) with `Content-Type: application/json`, `Access-Control-Allow-Origin: *`, short cache, and **no redirects**. Build with `domainDocument` (throws `TypeError` on invalid config); keep the 32-byte receiving secret key server-side and publish only `publicKeyOf(secretKey)`.

- `parseDomainDocument(json, origin)` rules (`DomainDocumentProblem`): object (`not-an-object`), `version: 1` (`bad-version`), non-blank `name` ≤ 100 UTF-16 units with no control/separator/format chars except ZWNJ/ZWJ (`bad-name`), optional same-origin `icon` without credentials (`bad-icon`), valid 64-hex secp256k1 `pubkey` (`bad-pubkey`), 1–5 `wss://` `relays` (`ws://` on loopback `http://`, no `#`/credentials; `bad-relays`), 1–10 exact same-origin `callbacks` without `?`/`#`/credentials (`bad-callbacks`).
- `fetchDomainDocument(origin, { fetch?, timeoutMs? })` (never throws; `credentials: "omit"`, `redirect: "error"`, `referrerPolicy: "no-referrer"`, 5s timeout, 4096-byte max; do not call server-side with user-supplied origins). Failures (`DomainFailure`): `invalid-origin`, `unreachable`, `too-large`, `invalid-json`, `invalid-document:<problem>`.

## Server (`@linky-fit/linkauth/server`)

- `verifyLinkauth(assertion, { audience, nonce, now?, maxAgeSeconds? })`: atomically pop and delete the session nonce first; pass configured `audience` (never `Host`). Invalid expectation throws `TypeError`. Failure reasons (`LinkauthFailureReason`, in order): `malformed`, `bad-signature`, `wrong-kind`, `wrong-template`, `wrong-audience`, `wrong-nonce` (constant-time), `expired` (`< now - maxAgeSeconds`, default `300`), `from-future` (`> now + 60`).
- `receiveLinkauth({ secretKey, relays, audience, nonce, now?, maxAgeSeconds?, maxWaitMs?, pool? })`: one-shot relay query (serverless-friendly) returning `VerifyResult` (`ok`, `expired`, `from-future`) or `{ ok: false, reason: "not-delivered" }`. Keep the nonce while `not-delivered`; consume atomically on any final result. Call `publicKeyOf(secretKey)` at boot; rate-limit polls.

## Client (`@linky-fit/linkauth/client`)

- `linkauthLinks({ audience, nonce, callbackUrl, signerApp?, signerAppUrl? })` returns `{ openUrl, qrUrl }` (pure; throws `TypeError` on invalid input; `signerApp`: `"production"` | `"nightly"`, `signerAppUrl` overrides for local dev).
- `readCallback(location.hash)` + `clearCallback()` returns `{ assertion }` (unverified), `{ error: "denied" | "invalid" }`, or `null`.
- `connectNip46({ audience, nonce, name, image?, relays, connectTimeoutMs?, replyTimeoutMs?, pool?, signal? })`: await `ready` (max 5s) before showing `uri`; keep `uri` out of logs; call `cancel()` on unmount. Rejects with `LinkauthError` (`code`: `cancelled`, `timeout`, `relays-unreachable`, `refused`).

## Signer (`@linky-fit/linkauth/signer`)

- Detect links with `isLinkauthLink(text)` and verify via `resolveLinkauthLink(text, { fetch?, timeoutMs? })` (never throws; fails closed with `not-a-linkauth-link`, `malformed-link`, `unverified-domain`, `callback-not-listed`; `parseLinkauthLink` is offline/unverified). Show `login.audience` prominently over `domain.name`.
- Deliver `"callback"` via `buildCallbackUrl(url, signed | "denied")`, or `"nostr"` by publishing `wrapAssertion(signed, pubkey)` to `relays` (send nothing on denial).
- For NIP-46, refuse if `fetchDomainDocument(origin)` succeeds; otherwise sign `LINKAUTH_KIND` only when `LINKAUTH_PERMISSION` was requested, `normalizeAudience(link.url)` is non-null, and `isCanonicalAuthTemplate(template, link.url)` is `true`.
