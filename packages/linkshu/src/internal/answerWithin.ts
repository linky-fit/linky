import { Duration, Effect } from "effect";
import { MintUnreachable } from "../domain/errors";
import type { MintUrl } from "../domain/primitives";

/** cashu-ts sets no HTTP timeout; a mint that never answers is unreachable after this. */
const MINT_ANSWER_TIMEOUT = Duration.seconds(15);

export const answerWithin =
  (mint: MintUrl, step: string, duration = MINT_ANSWER_TIMEOUT) =>
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E | MintUnreachable> =>
    Effect.timeoutOrElse(effect, {
      duration,
      orElse: () =>
        Effect.fail(
          new MintUnreachable({
            mint,
            detail: `${step} did not finish in time`,
          }),
        ),
    });
