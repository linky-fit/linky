import { Effect, Result, Schema } from "effect";
import { unwrapForIdentity, type SealKey } from "../internal/giftWrap";
import { SignedWrapEvent, tagValues } from "../internal/nostrEvent";
import type { Rumor } from "../internal/nostrEvent";
import type {
  LinkstrIdentityService,
  SigningIdentity,
} from "../services/LinkstrIdentity";
import { WrapDropped } from "./events";

export interface AuthenticatedWrap {
  readonly wrap: SignedWrapEvent;
  readonly rumor: Rumor;
}

const decodeWrapResult = Schema.decodeUnknownResult(SignedWrapEvent);

/**
 * Vertical-neutral half of inbound processing: validate the outer wrap,
 * decrypt, and authenticate the rumor. Verticals dispatch on the result's
 * rumor kind without touching raw events again.
 */
export const authenticateWrapEffect = (
  input: unknown,
  identity: SigningIdentity,
  sealKey?: SealKey,
): Effect.Effect<Result.Result<AuthenticatedWrap, WrapDropped>> => {
  const decodedWrap = decodeWrapResult(input);
  if (Result.isFailure(decodedWrap)) {
    return Effect.succeed(
      Result.fail(new WrapDropped({ wrapId: null, reason: "malformed-wrap" })),
    );
  }
  const wrap = decodedWrap.success;

  if (!tagValues(wrap.tags, "p").includes(identity.pubkey)) {
    return Effect.succeed(
      Result.fail(
        new WrapDropped({ wrapId: wrap.id, reason: "not-addressed-to-me" }),
      ),
    );
  }

  return unwrapForIdentity(wrap, identity, sealKey).pipe(
    Effect.map((result) =>
      result.pipe(
        Result.map((rumor) => ({ wrap, rumor })),
        Result.mapError(
          (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
        ),
      ),
    ),
  );
};

export const authenticateWrap = (
  input: unknown,
  identity: LinkstrIdentityService,
) => Effect.runSync(authenticateWrapEffect(input, identity));
