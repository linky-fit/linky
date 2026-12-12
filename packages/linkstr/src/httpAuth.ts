import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Result } from "effect";
import type { NostrSecretKey, UnixSeconds } from "./domain";
import {
  decodeVerifiedPlainEvent,
  signPlainEvent,
  singleTagValue,
  type PlainEventTemplate,
  type SignedPlainEvent,
} from "./internal/plainEvent";
import { secp256k1PublicKey } from "./internal/secp256k1";

const BLOSSOM_AUTH_KIND = 24242;
const HTTP_AUTH_KIND = 27235;
export interface BlossomUploadAuthDraft {
  readonly sha256: string;
  readonly serverDomain: string;
}
export interface PushOwnershipProofDraft {
  readonly action: "subscribe" | "unsubscribe";
  readonly challenge: string;
}
export interface Nip98AuthDraft {
  readonly url: string;
  readonly method: string;
  readonly payload?: Record<string, string>;
}
export type PushOwnershipProofFailure =
  | "malformed-event"
  | "invalid-signature"
  | "wrong-kind"
  | "invalid-challenge"
  | "invalid-action"
  | "invalid-pubkey-tag"
  | "invalid-pubkey"
  | "wrong-content";
export interface VerifiedPushOwnershipProof {
  readonly event: SignedPlainEvent;
  readonly action: PushOwnershipProofDraft["action"];
  readonly challenge: string;
}
const utf8 = new TextEncoder();
const authHeader = (
  tpl: PlainEventTemplate,
  sk: NostrSecretKey,
  now: UnixSeconds,
  urlSafe: boolean,
) => {
  let s = "";
  for (const b of utf8.encode(JSON.stringify(signPlainEvent(tpl, now, sk))))
    s += String.fromCharCode(b);
  const b64 = btoa(s);
  return `Nostr ${urlSafe ? b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "") : b64}`;
};
export const makeBlossomUploadAuthHeader = (
  d: BlossomUploadAuthDraft,
  sk: NostrSecretKey,
  now: UnixSeconds,
): string =>
  authHeader(
    {
      kind: BLOSSOM_AUTH_KIND,
      tags: [
        ["t", "upload"],
        ["expiration", String(now + 600)],
        ["x", d.sha256],
        ["server", d.serverDomain],
      ],
      content: "Upload Blob",
    },
    sk,
    now,
    true,
  );
export const makePushOwnershipProof = (
  d: PushOwnershipProofDraft,
  sk: NostrSecretKey,
  now: UnixSeconds,
): SignedPlainEvent =>
  signPlainEvent(
    {
      kind: HTTP_AUTH_KIND,
      tags: [
        ["challenge", d.challenge],
        ["action", d.action],
        ["pubkey", secp256k1PublicKey(sk)],
      ],
      content: `linky-push-${d.action}`,
    },
    now,
    sk,
  );
export const verifyPushOwnershipProof = (
  input: unknown,
): Result.Result<VerifiedPushOwnershipProof, PushOwnershipProofFailure> => {
  const dec = decodeVerifiedPlainEvent(input);
  if (Result.isFailure(dec)) return Result.fail(dec.failure);
  const event = dec.success;
  if (event.kind !== HTTP_AUTH_KIND) return Result.fail("wrong-kind");
  const challenge = singleTagValue(event.tags, "challenge");
  if (!challenge) return Result.fail("invalid-challenge");
  const action = singleTagValue(event.tags, "action");
  if (action !== "subscribe" && action !== "unsubscribe")
    return Result.fail("invalid-action");
  const pubkey = singleTagValue(event.tags, "pubkey");
  if (pubkey === null) return Result.fail("invalid-pubkey-tag");
  if (pubkey !== event.pubkey) return Result.fail("invalid-pubkey");
  if (event.content !== `linky-push-${action}`)
    return Result.fail("wrong-content");
  return Result.succeed({ event, action, challenge });
};
export const makeNip98AuthHeader = (
  d: Nip98AuthDraft,
  sk: NostrSecretKey,
  now: UnixSeconds,
): string =>
  authHeader(
    {
      kind: HTTP_AUTH_KIND,
      tags: [
        ["u", d.url],
        ["method", d.method],
        ...(d.payload
          ? [
              [
                "payload",
                bytesToHex(sha256(utf8.encode(JSON.stringify(d.payload)))),
              ],
            ]
          : []),
      ],
      content: "",
    },
    sk,
    now,
    false,
  );
