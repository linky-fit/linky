import { Schema } from "effect";
import { ClientId, Pubkey, RumorId, UnixSeconds } from "../domain/primitives";
import { CashuTokenText, GroupAction, PrivateImage } from "./domain";

export class TextBody extends Schema.TaggedClass<TextBody>()("TextBody", {
  text: Schema.String,
}) {}

export class ImageBody extends Schema.TaggedClass<ImageBody>()("ImageBody", {
  image: PrivateImage,
}) {}

export class TokenBody extends Schema.TaggedClass<TokenBody>()("TokenBody", {
  token: CashuTokenText,
}) {}

export const MessageBody = Schema.Union([TextBody, ImageBody, TokenBody]);
export type MessageBody = typeof MessageBody.Type;

export class ChatMessageReceived extends Schema.TaggedClass<ChatMessageReceived>()(
  "ChatMessageReceived",
  {
    messageId: RumorId,
    from: Pubkey,
    body: MessageBody,
    replyTo: Schema.NullOr(RumorId),
    root: Schema.NullOr(RumorId),
    editOf: Schema.NullOr(RumorId),
    clientId: Schema.NullOr(ClientId),
    sentAt: UnixSeconds,
  },
) {}

/**
 * Our own message observed on a relay — the echo of the self copy, or a send
 * from another device. The reconciliation signal, distinct by construction
 * from an incoming message.
 */
export class OwnChatMessageConfirmed extends Schema.TaggedClass<OwnChatMessageConfirmed>()(
  "OwnChatMessageConfirmed",
  {
    messageId: RumorId,
    to: Pubkey,
    body: MessageBody,
    replyTo: Schema.NullOr(RumorId),
    root: Schema.NullOr(RumorId),
    editOf: Schema.NullOr(RumorId),
    clientId: Schema.NullOr(ClientId),
    sentAt: UnixSeconds,
  },
) {}

/** A peer asked to drop a message of your conversation; `deleteOf` is its rumor id. */
export class ChatMessageDeleted extends Schema.TaggedClass<ChatMessageDeleted>()(
  "ChatMessageDeleted",
  {
    deletionId: RumorId,
    deleteOf: RumorId,
    from: Pubkey,
    sentAt: UnixSeconds,
  },
) {}

/** Echo of our own deletion — from this device or another one. */
export class OwnChatMessageDeletionConfirmed extends Schema.TaggedClass<OwnChatMessageDeletionConfirmed>()(
  "OwnChatMessageDeletionConfirmed",
  {
    deletionId: RumorId,
    deleteOf: RumorId,
    to: Pubkey,
    clientId: Schema.NullOr(ClientId),
    sentAt: UnixSeconds,
  },
) {}

export class GroupMessageReceived extends Schema.TaggedClass<GroupMessageReceived>()(
  "GroupMessageReceived",
  {
    messageId: RumorId,
    from: Pubkey,
    members: Schema.Array(Pubkey),
    text: Schema.String,
    subject: Schema.NullOr(Schema.String),
    replyTo: Schema.optional(RumorId),
    root: Schema.optional(RumorId),
    action: Schema.optional(GroupAction),
    image: Schema.optional(PrivateImage),
    sentAt: UnixSeconds,
  },
) {}

export const ChatInboxEvent = Schema.Union([
  GroupMessageReceived,
  ChatMessageReceived,
  OwnChatMessageConfirmed,
  ChatMessageDeleted,
  OwnChatMessageDeletionConfirmed,
]);
export type ChatInboxEvent = typeof ChatInboxEvent.Type;
