import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Result as R } from "effect";
import type { NostrSecretKey, UnixSeconds } from "./domain";
import {
  decodeVerifiedPlainEvent,
  signPlainEvent,
  singleTagValue,
  type PlainEventTemplate,
  type SignedPlainEvent,
} from "./internal/plainEvent";
import { secp256k1PublicKey } from "./internal/secp256k1";

const [BLOSSOM_AUTH_KIND, HTTP_AUTH_KIND] = [24242, 27235];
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
  const b64 = btoa(
    Array.from(utf8.encode(JSON.stringify(signPlainEvent(tpl, now, sk))), (b) =>
      String.fromCharCode(b),
    ).join(""),
  );
  return `Nostr ${urlSafe ? b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "") : b64}`;
};
export const makeBlossomUploadAuthHeader = (
  d: BlossomUploadAuthDraft,
  sk: NostrSecretKey,
  now: UnixSeconds,
): string => {
  const tags = [
    ["t", "upload"],
    ["expiration", String(now + 600)],
    ["x", d.sha256],
    ["server", d.serverDomain],
  ];
  return authHeader(
    { kind: BLOSSOM_AUTH_KIND, tags, content: "Upload Blob" },
    sk,
    now,
    true,
  );
};
export const makePushOwnershipProof = (
  d: PushOwnershipProofDraft,
  sk: NostrSecretKey,
  now: UnixSeconds,
): SignedPlainEvent => {
  const tags = [
    ["challenge", d.challenge],
    ["action", d.action],
    ["pubkey", secp256k1PublicKey(sk)],
  ];
  return signPlainEvent(
    { kind: HTTP_AUTH_KIND, tags, content: `linky-push-${d.action}` },
    now,
    sk,
  );
};
export const verifyPushOwnershipProof = (
  input: unknown,
): R.Result<VerifiedPushOwnershipProof, PushOwnershipProofFailure> => {
  const dec = decodeVerifiedPlainEvent(input);
  if (R.isFailure(dec)) return R.fail(dec.failure);
  const event = dec.success;
  if (event.kind !== HTTP_AUTH_KIND) return R.fail("wrong-kind");
  const challenge = singleTagValue(event.tags, "challenge");
  if (!challenge) return R.fail("invalid-challenge");
  const action = singleTagValue(event.tags, "action");
  if (action !== "subscribe" && action !== "unsubscribe")
    return R.fail("invalid-action");
  const pubkey = singleTagValue(event.tags, "pubkey");
  if (pubkey === null) return R.fail("invalid-pubkey-tag");
  if (pubkey !== event.pubkey) return R.fail("invalid-pubkey");
  return event.content === `linky-push-${action}`
    ? R.succeed({ event, action, challenge })
    : R.fail("wrong-content");
};
export const makeNip98AuthHeader = (
  d: Nip98AuthDraft,
  sk: NostrSecretKey,
  now: UnixSeconds,
): string => {
  const pl = d.payload
    ? [["payload", bytesToHex(sha256(utf8.encode(JSON.stringify(d.payload))))]]
    : [];
  return authHeader(
    {
      kind: HTTP_AUTH_KIND,
      tags: [["u", d.url], ["method", d.method], ...pl],
      content: "",
    },
    sk,
    now,
    false,
  );
};
