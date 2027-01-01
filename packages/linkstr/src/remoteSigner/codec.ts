import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { Effect, Option, Result, Schema } from "effect";
import * as nip04 from "nostr-tools/nip04";
import * as nip44 from "nostr-tools/nip44";
import { isPubkey, NostrSecretKey, Pubkey } from "../domain/primitives";
import type { UnixSeconds } from "../domain/primitives";
import { firstTagValue, SignedPlainEvent } from "../internal/nostrEvent";
import {
  decodeVerifiedPlainEvent,
  signPlainEvent,
} from "../internal/plainEvent";
import {
  nip44ConversationKey,
  secp256k1PublicKey,
} from "../internal/secp256k1";
import {
  NOSTR_CONNECT_KIND,
  type NostrConnectRpcResponse,
} from "../nostrConnect/codec";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import {
  SIGNER_CIPHER_METHODS,
  SignerEventTemplate,
  type SignerClientMetadata,
  type SignerPairing,
  type SignerRequest,
} from "./domain";

const KEY_SALT = utf8ToBytes("linky-nip46-signer");

export const newSignerConnectionId = (): string => bytesToHex(randomBytes(16));

/**
 * The remote-signer key of one connection. Derived, so no second secret is
 * stored; not the identity's key, so relays do not learn whose requests they
 * carry.
 */
export const signerConnectionKeys = (
  identity: LinkstrIdentityService,
  id: string,
): LinkstrIdentityService => {
  const secretKey = NostrSecretKey.make(
    hkdf(sha256, identity.secretKey, KEY_SALT, utf8ToBytes(id), 32),
  );
  return { secretKey, pubkey: Pubkey.make(secp256k1PublicKey(secretKey)) };
};

export const encodeBunkerUri = (
  signer: Pubkey,
  { relays, secret }: Pick<SignerPairing, "relays" | "secret">,
): string => {
  const params = new URLSearchParams();
  for (const relay of relays) params.append("relay", relay);
  params.set("secret", secret);
  return `bunker://${signer}?${params.toString()}`;
};

const RpcRequest = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    method: Schema.String,
    params: Schema.Array(Schema.Unknown).pipe(
      Schema.withDecodingDefaultType(Effect.succeed([])),
    ),
  }),
);
const decodeRpcRequest = Schema.decodeUnknownOption(RpcRequest);

export interface SignerRpc {
  readonly client: Pubkey;
  readonly eventId: string;
  readonly id: string;
  readonly method: string;
  readonly params: ReadonlyArray<string>;
}

const decryptFrom = (
  signer: LinkstrIdentityService,
  peer: Pubkey,
  content: string,
): string | null => {
  try {
    return nip44.decrypt(content, nip44ConversationKey(signer.secretKey, peer));
  } catch {
    return null;
  }
};

/** Null for a forged, foreign or malformed event, which nobody can be answered about. */
export const decodeSignerRpc = (
  signer: LinkstrIdentityService,
  raw: unknown,
): SignerRpc | null => {
  const event = Result.getOrNull(decodeVerifiedPlainEvent(raw));
  if (event === null || event.kind !== NOSTR_CONNECT_KIND) return null;
  const plaintext = decryptFrom(signer, event.pubkey, event.content);
  return Option.match(decodeRpcRequest(plaintext), {
    onNone: () => null,
    onSome: ({ id, method, params }) => ({
      client: event.pubkey,
      eventId: event.id,
      id,
      method,
      // Clients leave skipped optional params null.
      params: params.map((param) => (typeof param === "string" ? param : "")),
    }),
  });
};

/** A request the user's devices, which share the signer's key, answered. */
export interface SignerAnswered {
  readonly client: Pubkey;
  readonly eventId: string;
  /** The request's id. */
  readonly id: string;
}

const decodeRpcResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ id: Schema.String })),
);

/** Reads back a response `signer` authored on any device; null for anything else. */
export const decodeSignerResponse = (
  signer: LinkstrIdentityService,
  raw: unknown,
): SignerAnswered | null => {
  const event = Result.getOrNull(decodeVerifiedPlainEvent(raw));
  if (event?.kind !== NOSTR_CONNECT_KIND || event.pubkey !== signer.pubkey)
    return null;
  const client = firstTagValue(event.tags, "p");
  if (client === null || !isPubkey(client)) return null;
  return Option.match(
    decodeRpcResponse(decryptFrom(signer, client, event.content)),
    {
      onNone: () => null,
      onSome: ({ id }) => ({ client, eventId: event.id, id }),
    },
  );
};

export const encodeSignerResponse = (
  signer: LinkstrIdentityService,
  client: Pubkey,
  response: NostrConnectRpcResponse,
  now: UnixSeconds,
): SignedPlainEvent =>
  signPlainEvent(
    {
      kind: NOSTR_CONNECT_KIND,
      tags: [["p", client]],
      content: nip44.encrypt(
        // Strict clients want the `result` string beside an error too, and
        // nostr-tools reads any `error` as a failure, even an empty one.
        JSON.stringify(
          "error" in response ? { result: "", ...response } : response,
        ),
        nip44ConversationKey(signer.secretKey, client),
      ),
    },
    now,
    signer.secretKey,
  );

const decodeJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeTemplate = Schema.decodeUnknownOption(SignerEventTemplate);
const decodePeer = Schema.decodeUnknownOption(Pubkey);

const isCipherMethod = Schema.is(Schema.Literals(SIGNER_CIPHER_METHODS));

/** The key-using request an RPC makes, or the error its client gets. */
export const parseSignerRequest = (
  { method, params }: SignerRpc,
  now: UnixSeconds,
): Result.Result<SignerRequest, string> => {
  if (method === "sign_event") {
    const template = decodeJson(params[0]).pipe(
      Option.flatMap((json) => decodeTemplate({ created_at: now, ...json })),
    );
    return Option.isNone(template)
      ? Result.fail("invalid event template")
      : Result.succeed({ method, template: template.value });
  }
  if (!isCipherMethod(method)) {
    return Result.fail(`unsupported method ${method}`);
  }
  const peer = decodePeer(params[0]);
  const text = params[1];
  return Option.isNone(peer) || text === undefined
    ? Result.fail(`invalid ${method} params`)
    : Result.succeed({ method, peer: peer.value, text });
};

/** Uses the identity's key as asked; throws on a payload the cipher cannot take. */
export const performSignerRequest = (
  { secretKey }: LinkstrIdentityService,
  request: SignerRequest,
): string => {
  switch (request.method) {
    case "sign_event": {
      const { created_at, ...template } = request.template;
      return JSON.stringify(signPlainEvent(template, created_at, secretKey));
    }
    case "nip04_encrypt":
      return nip04.encrypt(secretKey, request.peer, request.text);
    case "nip04_decrypt":
      return nip04.decrypt(secretKey, request.peer, request.text);
    case "nip44_encrypt":
      return nip44.encrypt(
        request.text,
        nip44ConversationKey(secretKey, request.peer),
      );
    case "nip44_decrypt":
      return nip44.decrypt(
        request.text,
        nip44ConversationKey(secretKey, request.peer),
      );
  }
};

const trimmed = (value: unknown): string | null =>
  typeof value === "string" ? value.trim() || null : null;

/** The fourth `connect` param: what the client claims about itself. */
export const parseClientMetadata = (
  params: ReadonlyArray<string>,
): SignerClientMetadata => {
  const metadata = Option.getOrNull(decodeJson(params[3]));
  return {
    name: trimmed(metadata?.["name"]),
    url: trimmed(metadata?.["url"]),
  };
};
