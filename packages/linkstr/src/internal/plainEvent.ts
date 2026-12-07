import { Result, Schema } from "effect";
import { finalizeEvent } from "nostr-tools";
import type { NostrSecretKey, UnixSeconds } from "../domain/primitives";
import { SignedPlainEvent } from "./nostrEvent";
import type { NostrTags } from "./nostrEvent";
import { verifyNostrEvent } from "./secp256k1";

export interface PlainEventTemplate {
  readonly kind: number;
  readonly tags: NostrTags;
  readonly content: string;
}

const decodeSigned = Schema.decodeUnknownSync(SignedPlainEvent);
const decodeSignedResult = Schema.decodeUnknownResult(SignedPlainEvent);

export const signPlainEvent = (
  template: PlainEventTemplate,
  createdAt: UnixSeconds,
  secretKey: NostrSecretKey,
): SignedPlainEvent =>
  decodeSigned(
    finalizeEvent(
      {
        kind: template.kind,
        tags: template.tags,
        content: template.content,
        created_at: createdAt,
      },
      secretKey,
    ),
  );

export type PlainEventFailure = "malformed-event" | "invalid-signature";

/** Structural check only; callers must run `verifyNostrEvent` before trusting the event. */
export const decodeUnverifiedPlainEvent = (
  raw: unknown,
): Result.Result<SignedPlainEvent, "malformed-event"> =>
  decodeSignedResult(raw).pipe(
    Result.mapError((): "malformed-event" => "malformed-event"),
  );

/**
 * Plain events have no seal: the event signature is their only
 * authentication, so it is always verified before anything is decoded out.
 */
export const decodeVerifiedPlainEvent = (
  raw: unknown,
): Result.Result<SignedPlainEvent, PlainEventFailure> =>
  Result.gen(function* () {
    const event = yield* decodeUnverifiedPlainEvent(raw);
    if (!verifyNostrEvent(event)) {
      return yield* Result.fail<PlainEventFailure>("invalid-signature");
    }
    return event;
  });
