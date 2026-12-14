import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { NostrSecretKey, Pubkey } from "../domain/primitives";
import { deriveConversationKey } from "../identity/codec";
import { ProfileMetadata } from "../profiles/domain";
import { Schema } from "effect";
import { appMessageChannel } from "./AppMessages";
import { AppNamespace } from "./domain";

const uuid = Schema.String.check(Schema.isUUID(4));
export const VoiceCallId = uuid.pipe(Schema.brand("VoiceCallId"));
export type VoiceCallId = typeof VoiceCallId.Type;

const base = { callId: VoiceCallId, expiresAt: Schema.Int };
const revision = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 2147483647 }),
);
const signal = Schema.Union([
  Schema.Struct({
    ...base,
    type: Schema.Literals(["invite", "ringing", "decline"]),
  }),
  Schema.Struct({ ...base, type: Schema.Literal("accept"), device: uuid }),
  Schema.Struct({
    ...base,
    type: Schema.Literal("restart"),
    device: uuid,
    revision,
  }),
  Schema.Struct({
    ...base,
    type: Schema.Literal("hangup"),
    device: Schema.NullOr(uuid),
  }),
  Schema.Struct({
    ...base,
    type: Schema.Literals(["offer", "answer"]),
    device: uuid,
    revision: Schema.optional(revision),
    relayOnly: Schema.optional(Schema.Literal(true)),
    sdp: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(32768)),
  }),
]);
export type VoiceSignal = typeof signal.Type;

/** A single voice call. Offer and answer include gathered ICE candidates. */
export const voiceSignals = appMessageChannel(
  AppNamespace.make("linky.voice.v1"),
  signal,
);

export const acceptsVoiceCalls = (
  profile: ProfileMetadata | null | undefined,
) => profile?.extraFields?.linky_calls === voiceSignals.app;

export function withVoiceCalls(
  profile: ProfileMetadata | null,
  accept: boolean,
) {
  const extraFields = { ...profile?.extraFields };
  if (accept) extraFields.linky_calls = voiceSignals.app;
  else delete extraFields.linky_calls;
  return new ProfileMetadata({ ...profile, extraFields });
}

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
