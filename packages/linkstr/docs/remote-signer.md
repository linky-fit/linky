# Remote signer

`RemoteSigner` is the signer side of [NIP-46](https://github.com/nostr-protocol/nips/blob/master/46.md) for apps that stay connected: the user logs in to any Nostr app with the configured identity, and the app asks for each signature, encryption and decryption over relays. The identity's key never leaves the device. For the one-shot site login, see [Nostr Connect](./nostr-connect.md).

It needs the identity's secret key; with an external signer every call dies, so do not offer the feature there.

## Connecting an app

A connection is a `SignerConnection`: an `id`, the client's pubkey and the relays both sides use. You store it, together with what the user allowed, and serve it while your app runs. The `id` comes from `newSignerConnectionId()` and derives the key the client talks to, so a stored connection holds no secret, and two clients cannot be linked by the key they see. The client's `name` and `url` are its own claims: show them as unverified and authorize nothing by them. The same goes for a link's `perms`.

### From a `nostrconnect://` link

1. Parse it with `parseNostrConnectUri(text)`. When its `perms` name `sign_event:24139` or `sign_event:24138`, it is a site login: hand it to [`NostrConnect.login`](./nostr-connect.md#calling-it) instead.
2. Show the user what will connect and what it may do without asking. Any page can show such a link, so say to connect only what they started themselves.
3. Once they agree, store the connection and run `serve` with a `greeting` that carries the link's `secret`. It subscribes on every relay first, then answers the link. `onSent(false)` means no relay took the answer, so the app is not connected: drop the connection.

A client that connects again shows a new link with the same pubkey; replace its old connection.

### With a `bunker://` link

1. `createPairing(relays)` returns the `pairing` and its `uri` for the user to paste into the app. Creating it is the user's approval, so show the link to nobody else and never log it.
2. Run `servePairing({ pairing, authorize, onPaired })`. The first client that presents the secret is connected; everything else is ignored. `onPaired` runs before the client is answered: store the connection there and return whether that worked. `false` refuses the client, which can try the same link again. The same run then goes on serving it, so do not start `serve` for that `id` as well.

Interrupting a pairing nobody used makes its link worthless.

## Serving

```ts
import { Effect } from "effect";
import {
  BASIC_SIGNER_PERMISSIONS,
  RemoteSigner,
  signerPermission,
  type SignerConnection,
  type SignerRequest,
} from "@linky-fit/linkstr";

declare const connection: SignerConnection;
declare const askUser: (request: SignerRequest) => Promise<boolean>;

const program = Effect.flatMap(RemoteSigner, (signer) =>
  signer.serve({
    connection,
    authorize: async (request) =>
      BASIC_SIGNER_PERMISSIONS.includes(signerPermission(request)) ||
      askUser(request),
  }),
);
```

`serve` and `servePairing` run until interrupted and reopen subscriptions that end. They complete when the client logs out, which also ends every request still waiting: forget the connection then. Serve each connection once at a time; with several tabs, take a lock, or the user gets every question twice.

`authorize` decides each request that uses the key. `false` or a rejection refuses it. Requests run side by side, so one waiting for the user holds up no other. Clients give up after a while, often within a minute, so let a question expire.

### What the client can get

| Request                                                            | Answer                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------- |
| `connect`, `ping`, `get_public_key`                                | `ack`, `pong`, the identity's pubkey (hex)                    |
| `switch_relays`                                                    | `null`: keep the relays                                       |
| `logout`                                                           | `ack`, then serving completes                                 |
| `sign_event`                                                       | the event signed as given; a missing `created_at` becomes now |
| `nip44_encrypt`, `nip44_decrypt`, `nip04_encrypt`, `nip04_decrypt` | the text, once authorized                                     |
| anything else                                                      | an error                                                      |

Refused whatever `authorize` says:

- signing kinds 27235 (HTTP credentials, which open the user's own services), 24139 and 24138 (logins with an approval of their own)
- a decryption whose text carries ecash or the key of a NIP-60 wallet: whoever reads it can spend it. For NIP-04 this stops only honest apps: its ciphertext is not authenticated, so an app can garble a message until the check no longer sees the token

`BASIC_SIGNER_PERMISSIONS` covers what clients sign all the time: notes, reposts, reactions, comments and relay authentication. `isRememberableSignerPermission` is false for the profile, relay lists and nutzap info, where one bad event redirects payments or messages: ask every time. Before remembering a decrypt permission, tell the user it opens all their private messages.

## Wire format

Every message is a kind 24133 plain event tagged `["p", <recipient>]`, with NIP-44 v2 content between the client pubkey and the connection's own key, which is HKDF-SHA256 over the identity's secret key with the connection `id`. Subscriptions ask for `kinds: [24133]`, `#p: [connection key]` and `since: now - 60`, and for a known client also `authors`. Forged events, events that do not decrypt and repeated event ids are ignored. The events are ephemeral, so a request sent while nobody serves the connection is lost.

Responses are `{ id, result }`, or `{ id, result: "", error }` for a refusal. The answer to a `nostrconnect://` link is `{ id: <random>, result: <the link's secret> }`.
