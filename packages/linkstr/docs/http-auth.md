# HTTP auth

Signed Nostr events used as HTTP credentials, never published to relays:

- `makeBlossomUploadAuthHeader(draft, secretKey, now)` -> `"Nostr <base64url>"`
- `makeNip98AuthHeader(draft, secretKey, now)` -> `"Nostr <base64>"`
- `makePushOwnershipProof(draft, secretKey, now)` & `verifyPushOwnershipProof(input)`

## Wire format

- Blossom (kind 24242): `["t", "upload"]`, `["expiration", now + 600]`, `["x", sha256]`, `["server", serverDomain]`, content `"Upload Blob"`.
- NIP-98 (kind 27235): `["u", url]`, `["method", method]`, optional `["payload", sha256(JSON.stringify(payload))]`, content `""`.
- Push ownership proof (kind 27235): single `challenge`, `action` (`"subscribe" | "unsubscribe"`), `pubkey` matching signer, content `"linky-push-<action>"`.
