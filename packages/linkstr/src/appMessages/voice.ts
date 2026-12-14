import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { NostrSecretKey, Pubkey } from "../domain/primitives";
import { deriveConversationKey } from "../identity/codec";
import { Schema } from "effect";
import { appMessageChannel } from "./AppMessages";
import { AppNamespace } from "./domain";

const uuid = Schema.String.check(Schema.isUUID(4));
export const VoiceCallId = uuid.pipe(Schema.brand("VoiceCallId"));
export type VoiceCallId = typeof VoiceCallId.Type;

const base = { callId: VoiceCallId, expiresAt: Schema.Int };
const signal = Schema.Union([
  Schema.Struct({
    ...base,
    type: Schema.Literals(["invite", "ringing", "decline"]),
  }),
  Schema.Struct({ ...base, type: Schema.Literal("accept"), device: uuid }),
  Schema.Struct({
    ...base,
    type: Schema.Literal("hangup"),
    device: Schema.NullOr(uuid),
  }),
  Schema.Struct({
    ...base,
    type: Schema.Literals(["offer", "answer"]),
    device: uuid,
    sdp: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(32768)),
  }),
]);
export type VoiceSignal = typeof signal.Type;

/** A single voice call. Offer and answer include gathered ICE candidates. */
export const voiceSignals = appMessageChannel(
  AppNamespace.make("linky.voice.v1"),
  signal,
);

/** A pairwise, directional wake capability. Only register its digest on the receiving phone. */
export function voiceWake(
  secret: NostrSecretKey,
  peer: Pubkey,
  recipient: Pubkey,
) {
  const key = hmac(
    sha256,
    deriveConversationKey(secret, peer),
    utf8ToBytes(`linky.voice.wake.v1:${recipient}`),
  );
  return { key: bytesToHex(key), digest: bytesToHex(sha256(key)) };
}
