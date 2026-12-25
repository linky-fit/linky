import { Context, Effect, Layer, Schema } from "effect";
import type { NoRelayReachable, RecipientNotReached } from "../domain/errors";
import type { Pubkey } from "../domain/primitives";
import { decodeNprofile } from "../identity/codec";
import { allowedPeerRelay } from "../relayLists/peer";
import {
  makeWrapSendContext,
  recipientInbox,
  sendToPeer,
} from "../internal/wrapSend";
import type {
  PeerSendOptions,
  PeerSendOutcome,
  PushedSendOptions,
} from "../internal/wrapSend";
import {
  encodeDeletionRumor,
  encodeEditRumor,
  encodeImageMessageRumor,
  encodeTextMessageRumor,
  encodeTokenMessageRumor,
} from "./codec";
import {
  ChatMessageReceipt,
  MessageDeletionReceipt,
  MessageEditReceipt,
  PaymentRequestPayloadText,
  type DeleteMessageDraft,
  type EditMessageDraft,
  type GroupSendDraft,
  type ImageMessageDraft,
  type TextMessageDraft,
  type TokenMessageDraft,
} from "./domain";
import { sendGroupMessage } from "./group";

const chatReceipt = (outcome: PeerSendOutcome): ChatMessageReceipt =>
  new ChatMessageReceipt(outcome);

export class Chat extends Context.Service<Chat>()("linkstr/Chat", {
  make: Effect.gen(function* () {
    const context = yield* makeWrapSendContext;

    const sendText = (
      draft: TextMessageDraft,
      options?: PushedSendOptions<ChatMessageReceipt>,
    ): Effect.Effect<
      ChatMessageReceipt,
      RecipientNotReached | NoRelayReachable
    > =>
      sendToPeer(context, "chat.sendText", draft, {
        encode: encodeTextMessageRumor,
        onAccepted: options?.onAccepted,
        receipt: chatReceipt,
        pushMarkRecipientCopy: options?.pushMark ?? true,
      });

    const sendImage = (
      draft: ImageMessageDraft,
      options?: PushedSendOptions<ChatMessageReceipt>,
    ): Effect.Effect<
      ChatMessageReceipt,
      RecipientNotReached | NoRelayReachable
    > =>
      sendToPeer(context, "chat.sendImage", draft, {
        encode: encodeImageMessageRumor,
        onAccepted: options?.onAccepted,
        receipt: chatReceipt,
        pushMarkRecipientCopy: options?.pushMark ?? true,
      });

    const resolvePaymentRequestRelays = (peer: Pubkey, nprofile: string) => {
      const target = decodeNprofile(nprofile);
      if (target?.pubkey !== peer) return Effect.succeed([]);
      if (!context.relayPolicy.dmRelays)
        return Effect.succeed(context.relayPolicy.writeRelays);
      const hints = target.relays
        .filter(allowedPeerRelay(context.relayPolicy))
        .slice(0, 4);
      return recipientInbox(context, peer, {
        hints,
        fallback: hints.slice(0, 3),
      });
    };

    const sendToken = (
      draft: TokenMessageDraft,
      options?: PeerSendOptions<ChatMessageReceipt>,
    ): Effect.Effect<
      ChatMessageReceipt,
      RecipientNotReached | NoRelayReachable
    > =>
      sendToPeer(context, "chat.sendToken", draft, {
        encode: encodeTokenMessageRumor,
        onAccepted: options?.onAccepted,
        receipt: chatReceipt,
        order: "recipientFirst",
        inbox:
          draft.paymentRequestNprofile !== undefined &&
          Schema.is(PaymentRequestPayloadText)(draft.token)
            ? resolvePaymentRequestRelays(
                draft.to,
                draft.paymentRequestNprofile,
              )
            : undefined,
      });

    const edit = (
      draft: EditMessageDraft,
      options?: PeerSendOptions<MessageEditReceipt>,
    ): Effect.Effect<
      MessageEditReceipt,
      RecipientNotReached | NoRelayReachable
    > =>
      sendToPeer(context, "chat.edit", draft, {
        encode: encodeEditRumor,
        onAccepted: options?.onAccepted,
        receipt: (outcome) =>
          new MessageEditReceipt({ ...outcome, editOf: draft.editOf }),
      });

    const deleteMessage = (
      draft: DeleteMessageDraft,
      options?: PeerSendOptions<MessageDeletionReceipt>,
    ): Effect.Effect<
      MessageDeletionReceipt,
      RecipientNotReached | NoRelayReachable
    > =>
      sendToPeer(context, "chat.deleteMessage", draft, {
        encode: encodeDeletionRumor,
        onAccepted: options?.onAccepted,
        receipt: (outcome) =>
          new MessageDeletionReceipt({ ...outcome, deleteOf: draft.deleteOf }),
      });

    return {
      sendText,
      sendImage,
      sendToken,
      resolvePaymentRequestRelays,
      edit,
      deleteMessage,
      sendGroupMessage: (draft: GroupSendDraft) =>
        sendGroupMessage(context, draft),
    } as const;
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
