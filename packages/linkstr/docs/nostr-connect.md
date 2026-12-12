# Nostr Connect

Single-handshake NIP-46 (`nostrconnect://`) remote signer (`NostrConnect.login`) and client (`NostrConnectClient.open`). Nothing is persisted.

## Wire format

Ephemeral kind 24133 events encrypted with NIP-44 to the peer (`["p", peer]`). Parse links with `parseNostrConnectUri`, build with `encodeNostrConnectUri`.

## The site login event

`NostrConnect.login` signs kind 24139 (`@linky-fit/linkauth`) only when `sign_event:24139` was requested (`linkauthAudience(req) !== null`) and the template matches the link's origin. All other kinds (including NIP-98 27235) are refused with `NostrConnectRequestRefused`.

## Device authorization

Kind 24138 (`deviceAuthorizationTemplate({ device, app })`, `["linky", "device_authorization"]`, `["p", device]`, `["app", app]`, never published) is signed only when `DEVICE_AUTHORIZATION_PERMISSION` (`sign_event:24138`) was requested (`requestsDeviceAuthorization`) and `app === request.name`. Verify with `verifyDeviceAuthorization(raw)`.
