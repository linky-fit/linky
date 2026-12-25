import { Context, Effect, Layer } from "effect";
import type { NoRelayReachable, RecipientNotReached } from "../domain/errors";
import { makeWrapSendContext, sendToPeer } from "../internal/wrapSend";
import type { PeerSendOptions } from "../internal/wrapSend";
import { encodeReactionRumor, encodeRetractionRumor } from "./codec";
import {
  ReactionReceipt,
  RetractionReceipt,
  type ReactionDraft,
  type RetractionDraft,
} from "./domain";

export class Reactions extends Context.Service<Reactions>()(
  "linkstr/Reactions",
  {
    make: Effect.gen(function* () {
      const context = yield* makeWrapSendContext;

      const react = (
        draft: ReactionDraft,
        options?: PeerSendOptions<ReactionReceipt>,
      ): Effect.Effect<
        ReactionReceipt,
        RecipientNotReached | NoRelayReachable
      > =>
        sendToPeer(context, "reactions.react", draft, {
          encode: encodeReactionRumor,
          onAccepted: options?.onAccepted,
          receipt: (outcome) => new ReactionReceipt(outcome),
        });

      const retract = (
        draft: RetractionDraft,
        options?: PeerSendOptions<RetractionReceipt>,
      ): Effect.Effect<
        RetractionReceipt,
        RecipientNotReached | NoRelayReachable
      > =>
        sendToPeer(context, "reactions.retract", draft, {
          encode: encodeRetractionRumor,
          onAccepted: options?.onAccepted,
          receipt: (outcome) => new RetractionReceipt(outcome),
        });

      return { react, retract } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
