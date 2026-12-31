# Identity and keys

How strings become keys and how keys become the `LinkstrIdentity` service. You need it at login, when parsing user-entered pubkeys, and when wiring a non-React runtime.

## Codecs

The decoders (`decodeNsec`, `decodeNpub`, `decodeNprofile`, `decodeNprofilePubkey`, `parsePubkey`, `identityFromNsec`) return `null` on any bad input; nothing throws. `decodeNprofile` returns the key with the nprofile's relay hints, keeping only valid relay urls, each once. `parsePubkey` accepts `npub1…` or 64-hex in any case, so use it for user input. The encoders (`encodeNsec`, `encodeNpub`, `encodeNprofile`) and `derivePubkey` take already-branded values and cannot fail. Consumers never import `nostr-tools`: these codecs cover every key operation, the verticals cover every event, and `SignedPlainEvent` is exported for the HTTP-auth payloads that must be serialized.

```ts
import { encodeNpub, identityFromNsec, parsePubkey } from "@linky-fit/linkstr";

const login = (nsec: string) => {
  const identity = identityFromNsec(nsec.trim());
  if (identity === null) throw new Error("not an nsec");
  return { ...identity, npub: encodeNpub(identity.pubkey) };
};

const peerFromInput = (raw: string) => parsePubkey(raw.trim()); // Pubkey | null
```

`deriveConversationKey(secretKey, pubkey)` returns the 32-byte NIP-44 conversation key of a pair; both sides derive the same bytes without exchanging anything, so apps can feed it to a KDF for a pairwise secret of their own. Treat it like the secret key: never log it or put it in an inspector event.

The codecs validate cryptographic keys, not just their length: `parsePubkey`, `decodeNpub`, `Pubkey.make` and `Schema.is(Pubkey)` all reject a 64-hex string that is not a point on the curve, and `NostrSecretKey` requires bytes a public key can be derived from. If you keep pubkeys as plain strings in storage, revalidate them with `Schema.is(Pubkey)` before building a draft, so a corrupt value fails at the boundary rather than inside a send or an unwrap.

## Native signatures

On devices where JavaScript signing is slow, install a trusted local BIP-340 implementation with `installSchnorrBackend(backend)` once at startup. The first backend handles gift wraps and plain events. Only install code you trust with the secret key. Keep it on device and never log it. Event ids, signatures and x-only public keys use hex. Linkstr hashes the event before verification and verifies locally generated signatures. Without a backend or if the native library throws, it uses nostr-tools.

## `LinkstrIdentity`

Every signing and unwrapping path reads the identity from this service. Supply either `secretKey` or `signer` to `linkstrServices`, `runLinkstr`, `makeLinkstrRuntime` or the React runtime. For a local layer you can also call `LinkstrIdentity.fromSecretKey(secretKey)`. Only local identities expose `secretKey`.

```ts
import { Effect } from "effect";
import { LinkstrIdentity } from "@linky-fit/linkstr";

const whoAmI = Effect.map(LinkstrIdentity, (identity) => identity.pubkey);
```

Read `pubkey` from it when you need "me" (for example to tell an own echo from a peer fact). Do not copy `secretKey` anywhere else, and never put it, an nsec or seed words into logs or inspector events ([diagnostics.md](./diagnostics.md#what-the-inspector-never-contains)).

Identity is fixed for the lifetime of a runtime. To switch accounts, build a new runtime: `runLinkstr` does that per call, and linkstr-react rebuilds when `linkstrConfigAtom` changes ([react.md](./react.md#identity-switches)). The outbox refuses jobs stored under another pubkey ([outbox.md](./outbox.md#retry-and-ordering)).

## External signers

Bind an `ExternalSigner` to one validated public key. Its signing callback takes serialized event JSON and returns the hex signature. The other callbacks encrypt and decrypt NIP-44 v2 with the peer key provided. Reject refused requests without including the payload in the error. The signer is trusted with plaintext.

Before activating the identity, await `checkExternalSigner(signer)`. It round-trips a random value to self and signs a seal without contacting relays. Keep the previous identity on failure. `signExternal(signer, template)` validates the signature against the requested event and key before returning the signed event. A refusal or invalid signature rejects the promise. A failed wrap returns `SignerUnavailable`. Restore access to the same signer and the outbox will retry queued sends. For direct publishes, restore access before retrying. Plain event and mute list callbacks that reject fail the operation as a defect.

Gift wraps, plain events, relay authentication, private mute lists and [private contact sets](./plain-events.md#private-contact-sets) use the signer. An unavailable signer holds the inbox cursor for that open. Reopen after restoring access to replay unhandled wraps. Use a local identity for [listings](./listings.md), which need shared key derivation, or to serve [Nostr Connect](./nostr-connect.md) login requests.
