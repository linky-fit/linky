# @linky-fit/linkstr guides

Start with [getting-started.md](./getting-started.md), [concepts.md](./concepts.md), [inbox.md](./inbox.md), and [react.md](./react.md) (for `@linky-fit/linkstr-react`).

## Kind index

| Kind  | Purpose                                | Wrapped | Push       | Guide                                                                        |
| ----- | -------------------------------------- | ------- | ---------- | ---------------------------------------------------------------------------- |
| 14    | chat text, cashu token, edit           | yes     | text yes   | [chat.md](./chat.md#wire-format)                                             |
| 15    | chat image/PDF                         | yes     | yes        | [chat.md](./chat.md#wire-format)                                             |
| 7     | reaction                               | yes     | no         | [reactions.md](./reactions.md#wire-format)                                   |
| 5     | reaction retraction / message deletion | yes     | no         | [reactions.md](./reactions.md#wire-format), [chat.md](./chat.md#wire-format) |
| 24133 | payment notice                         | yes     | yes        | [payment-kinds.md](./payment-kinds.md#payment-notices)                       |
| 24135 | bank payment offer snapshot            | yes     | per status | [payment-kinds.md](./payment-kinds.md#bank-offers)                           |
| 24136 | seen receipt                           | yes     | no         | [seen-receipts.md](./seen-receipts.md#wire-format)                           |
| 24137 | app message                            | yes     | no         | [app-messages.md](./app-messages.md#wire-format)                             |
| 0     | profile metadata                       | no      | n/a        | [plain-events.md](./plain-events.md#profiles-and-status)                     |
| 30315 | status (`d=general`)                   | no      | n/a        | [plain-events.md](./plain-events.md#profiles-and-status)                     |
| 10000 | mute list                              | no      | n/a        | [plain-events.md](./plain-events.md#mute-list)                               |
| 10002 | relay list (NIP-65)                    | no      | n/a        | [plain-events.md](./plain-events.md#relay-lists)                             |
| 10050 | DM relay list (NIP-17)                 | no      | n/a        | [plain-events.md](./plain-events.md#relay-lists)                             |
| 30078 | app data (NIP-78)                      | no      | n/a        | [plain-events.md](./plain-events.md#app-data-nip-78)                         |
| 34133 | listings (encrypted per recipient)     | no      | n/a        | [listings.md](./listings.md#wire-format)                                     |
| 24133 | NIP-46 Nostr Connect (ephemeral)       | no      | n/a        | [nostr-connect.md](./nostr-connect.md#wire-format)                           |
| 24138 | device authorization (never published) | no      | n/a        | [nostr-connect.md](./nostr-connect.md#device-authorization)                  |
| 24139 | site login (never published)           | no      | n/a        | [nostr-connect.md](./nostr-connect.md#the-site-login-event)                  |
| 24242 | Blossom upload auth (never published)  | no      | n/a        | [http-auth.md](./http-auth.md#wire-format)                                   |
| 27235 | NIP-98 auth, push ownership proof      | no      | n/a        | [http-auth.md](./http-auth.md#wire-format)                                   |

Other guides: [outbox.md](./outbox.md), [identity-and-keys.md](./identity-and-keys.md), [push-inbox.md](./push-inbox.md), [diagnostics.md](./diagnostics.md), [testing.md](./testing.md).
