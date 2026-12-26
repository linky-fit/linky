import type {
  ExternalSigner,
  SigningIdentity,
} from "../services/LinkstrIdentity";
import { SignerUnavailable } from "../domain/errors";
import { signExternal } from "./externalSigner";
import { Effect, type Result, Schema } from "effect";
import { generateSecretKey, getEventHash } from "nostr-tools";
import { decrypt, encrypt } from "nostr-tools/nip44";
import type { NostrSecretKey, Pubkey } from "../domain/primitives";
import { Rumor, SignedSealEvent, SignedWrapEvent } from "./nostrEvent";
import {
  mayBeNip44Payload,
  nip44ConversationKey,
  signNostrEvent,
  verifyNostrEvent,
} from "./secp256k1";
import { nowSeconds } from "./time";

export type UnwrapFailure =
  | "signer-unavailable"
  | "invalid-wrap"
  | "invalid-rumor-timestamp"
  | "unwrap-failed"
  | "invalid-seal"
  | "sender-forged"
  | "malformed-rumor"
  | "forged-rumor-id";

const decodeWrap = Schema.decodeUnknownSync(SignedWrapEvent);
const decodeSealResult = Schema.decodeUnknownResult(SignedSealEvent);
const decodeRumorResult = Schema.decodeUnknownResult(Rumor);

const TWO_DAYS_SECONDS = 2 * 24 * 60 * 60;
const MAX_FUTURE_RUMOR_SKEW_SECONDS = 5 * 60;

export const LINKY_PUSH_MARKER_TAG = "linky";
export const LINKY_PUSH_MARKER_VALUE = "push";

export interface WrapRumorOptions {
  readonly pushMarker?: boolean;
}

const randomTimestampSeconds = (): number =>
  Math.round(Math.round(Date.now() / 1000) - Math.random() * TWO_DAYS_SECONDS);

const createSeal = (
  rumor: Rumor,
  senderSecretKey: NostrSecretKey,
  recipient: Pubkey,
) =>
  signNostrEvent(
    {
      kind: 13,
      content: encrypt(
        JSON.stringify(rumor),
        nip44ConversationKey(senderSecretKey, recipient),
      ),
      created_at: randomTimestampSeconds(),
      tags: [],
    },
    senderSecretKey,
  );

export const wrapRumorFor = (
  rumor: Rumor,
  senderSecretKey: NostrSecretKey,
  recipient: Pubkey,
  options?: WrapRumorOptions,
): SignedWrapEvent => {
  const seal = createSeal(rumor, senderSecretKey, recipient);
  return wrapSeal(seal, recipient, options);
};

export const wrapForIdentity = (
  rumor: Rumor,
  identity: SigningIdentity,
  recipient: Pubkey,
  options?: WrapRumorOptions,
) =>
  Effect.gen(function* () {
    if ("secretKey" in identity)
      return wrapRumorFor(rumor, identity.secretKey, recipient, options);
    const seal = yield* Effect.tryPromise({
      try: async () =>
        signExternal(identity, {
          kind: 13,
          content: await identity.encrypt(recipient, JSON.stringify(rumor)),
          created_at: randomTimestampSeconds(),
          tags: [],
        }),
      catch: () => new SignerUnavailable({}),
    });
    return wrapSeal(seal, recipient, options);
  });

const wrapSeal = (
  seal: ReturnType<typeof signNostrEvent>,
  recipient: Pubkey,
  options?: WrapRumorOptions,
) => {
  const randomKey = generateSecretKey();
  const tags: string[][] =
    options?.pushMarker === true
      ? [
          ["p", recipient],
          [LINKY_PUSH_MARKER_TAG, LINKY_PUSH_MARKER_VALUE],
        ]
      : [["p", recipient]];
  return decodeWrap(
    signNostrEvent(
      {
        kind: 1059,
        content: encrypt(
          JSON.stringify(seal),
          nip44ConversationKey(randomKey, recipient),
        ),
        created_at: randomTimestampSeconds(),
        tags,
      },
      randomKey,
    ),
  );
};

type Decryptor = ExternalSigner | { readonly secretKey: NostrSecretKey };

const decryptJson = (
  identity: Decryptor,
  peer: Pubkey,
  payload: string,
  sealKey?: SealKey,
): Effect.Effect<unknown, UnwrapFailure> => {
  if (!("secretKey" in identity) && !mayBeNip44Payload(payload))
    return Effect.fail("unwrap-failed");
  const plaintext =
    "secretKey" in identity
      ? Effect.try({
          try: () =>
            decrypt(
              payload,
              sealKey
                ? sealKey(peer)
                : nip44ConversationKey(identity.secretKey, peer),
            ),
          catch: (): UnwrapFailure => "unwrap-failed",
        })
      : Effect.tryPromise({
          try: () => identity.decrypt(peer, payload),
          catch: (): UnwrapFailure => "signer-unavailable",
        });
  return Effect.flatMap(plaintext, (text) =>
    Effect.try({
      try: (): unknown => JSON.parse(text),
      catch: (): UnwrapFailure => "unwrap-failed",
    }),
  );
};

/** The NIP-44 conversation key between the recipient and a seal's author. */
export type SealKey = (sender: Pubkey) => Uint8Array;

/**
 * A `SealKey` that derives each sender's key once: every seal of one sender
 * derives the same key, an ECDH multiplication each (~40 ms on Hermes). The
 * keys live as long as the returned function, so its owner decides how long.
 */
export const makeSealKeys = (recipientSecretKey: NostrSecretKey): SealKey => {
  const keys = new Map<Pubkey, Uint8Array>();
  return (sender) => {
    const known = keys.get(sender);
    if (known !== undefined) return known;
    const key = nip44ConversationKey(recipientSecretKey, sender);
    if (keys.size >= 1_000) keys.clear();
    keys.set(sender, key);
    return key;
  };
};

/**
 * Authenticated unwrap. nostr-tools' `unwrapEvent` verifies nothing, so this
 * decrypts by hand and enforces what NIP-59 leaves to the reader:
 * - the outer signature is valid before decrypting,
 * - the seal signature authenticates the sender,
 * - the rumor author is the seal author and not the ephemeral wrap key,
 *   otherwise the sender identity is forgeable,
 * - the rumor id is the hash of the rumor, otherwise dedupe, receipts and
 *   retraction references can be poisoned.
 */
export const unwrapForIdentity = (
  wrap: SignedWrapEvent,
  identity: Decryptor,
  sealKey?: SealKey,
): Effect.Effect<Result.Result<Rumor, UnwrapFailure>> =>
  Effect.result(
    Effect.gen(function* () {
      if (!verifyNostrEvent(wrap)) {
        return yield* Effect.fail<UnwrapFailure>("invalid-wrap");
      }
      const sealJson = yield* decryptJson(identity, wrap.pubkey, wrap.content);
      const seal = yield* Effect.fromResult(decodeSealResult(sealJson)).pipe(
        Effect.mapError((): UnwrapFailure => "invalid-seal"),
      );
      if (!verifyNostrEvent(seal)) {
        return yield* Effect.fail<UnwrapFailure>("invalid-seal");
      }

      const rumorJson = yield* decryptJson(
        identity,
        seal.pubkey,
        seal.content,
        sealKey,
      );
      const rumor = yield* Effect.fromResult(decodeRumorResult(rumorJson)).pipe(
        Effect.mapError((): UnwrapFailure => "malformed-rumor"),
      );
      if (
        rumor.created_at >
        (yield* nowSeconds) + MAX_FUTURE_RUMOR_SKEW_SECONDS
      ) {
        return yield* Effect.fail<UnwrapFailure>("invalid-rumor-timestamp");
      }
      if (rumor.pubkey !== seal.pubkey || rumor.pubkey === wrap.pubkey) {
        return yield* Effect.fail<UnwrapFailure>("sender-forged");
      }
      if (rumor.id !== getEventHash(rumor)) {
        return yield* Effect.fail<UnwrapFailure>("forged-rumor-id");
      }
      return rumor;
    }),
  );

export const unwrapToRumor = (
  wrap: SignedWrapEvent,
  secretKey: NostrSecretKey,
) => Effect.runSync(unwrapForIdentity(wrap, { secretKey }));
