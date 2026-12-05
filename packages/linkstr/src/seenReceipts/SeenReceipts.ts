import { Context, Effect, Layer } from "effect";
import type { NoRelayReachable, RecipientNotReached } from "../domain/errors";
import { makeWrapSendContext, sendToPeer } from "../internal/wrapSend";
import { encodeSeenReceiptRumor } from "./codec";
import { SeenReceiptSendReceipt, type SeenReceiptDraft } from "./domain";

export class SeenReceipts extends Context.Service<SeenReceipts>()(
  "linkstr/SeenReceipts",
  {
    make: Effect.gen(function* () {
      const context = yield* makeWrapSendContext;

      const send = (
        draft: SeenReceiptDraft,
      ): Effect.Effect<
        SeenReceiptSendReceipt,
        RecipientNotReached | NoRelayReachable
      > =>
        sendToPeer(context, "seenReceipts.send", draft, {
          encode: encodeSeenReceiptRumor,
          receipt: (outcome) => new SeenReceiptSendReceipt(outcome),
          order: draft.recipientFirst === true ? "recipientFirst" : "parallel",
        });

      const writeRelayConnected = Effect.suspend(() =>
        context.transport.connect === undefined
          ? Effect.succeed(true)
          : context.transport.connect(context.relayPolicy.writeRelays),
      );

      const sendLatest = (
        draftNow: () => SeenReceiptDraft | null,
      ): Effect.Effect<
        SeenReceiptSendReceipt | null,
        RecipientNotReached | NoRelayReachable
      > =>
        Effect.flatMap(writeRelayConnected, (connected) => {
          const draft = connected ? draftNow() : null;
          return draft === null ? Effect.succeed(null) : send(draft);
        });

      return { send, sendLatest } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
