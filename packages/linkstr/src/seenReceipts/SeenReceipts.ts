import { Context, Effect, Layer } from "effect";
import type { NoRelayReachable, RecipientNotReached } from "../domain/errors";
import {
  makeWrapSendContext,
  recipientInbox,
  sendToPeer,
} from "../internal/wrapSend";
import { encodeSeenReceiptRumor } from "./codec";
import { SeenReceiptSendReceipt, type SeenReceiptDraft } from "./domain";

export class SeenReceipts extends Context.Service<SeenReceipts>()(
  "linkstr/SeenReceipts",
  {
    make: Effect.gen(function* () {
      const context = yield* makeWrapSendContext;

      const publish = (
        draft: SeenReceiptDraft,
        inbox?: ReturnType<typeof recipientInbox>,
      ): Effect.Effect<
        SeenReceiptSendReceipt,
        RecipientNotReached | NoRelayReachable
      > =>
        sendToPeer(context, "seenReceipts.send", draft, {
          inbox,
          encode: encodeSeenReceiptRumor,
          receipt: (outcome) => new SeenReceiptSendReceipt(outcome),
          order: draft.recipientFirst === true ? "recipientFirst" : "parallel",
        });

      const send = (draft: SeenReceiptDraft) => publish(draft);

      const sendLatest = (
        draftNow: () => SeenReceiptDraft | null,
      ): Effect.Effect<
        SeenReceiptSendReceipt | null,
        RecipientNotReached | NoRelayReachable
      > =>
        Effect.gen(function* () {
          const { relayPolicy, transport } = context;
          const peer = relayPolicy.dmRelays ? draftNow()?.to : undefined;
          if (relayPolicy.dmRelays && !peer) return null;
          const relays = peer
            ? yield* recipientInbox(context, peer).pipe(
                Effect.catch(() => Effect.succeed([])),
              )
            : relayPolicy.writeRelays;
          if (transport.connect && !(yield* transport.connect(relays)))
            return null;
          const draft = draftNow();
          if (!draft || (peer && draft.to !== peer)) return null;
          return yield* publish(draft, Effect.succeed(relays));
        });

      return { send, sendLatest } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
