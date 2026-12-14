import { Effect, Option, Schema } from "effect";
import { WrapDelivery } from "../domain/delivery";
import {
  ClientId,
  Pubkey,
  RelayUrl,
  RumorId,
  UnixSeconds,
} from "../domain/primitives";
import { Emoji } from "../reactions/domain";
import { parseCashuToken } from "./cashuToken";

/** Kind of the message a deletion refers to; the codec maps this to the ["k"] tag. */
export const DeletedMessageKind = Schema.Literals(["text", "image"]);
export type DeletedMessageKind = typeof DeletedMessageKind.Type;

const LOWERCASE_HEX_64 = /^[0-9a-f]{64}$/;
const LOWERCASE_HEX_24 = /^[0-9a-f]{24}$/;

export const MessageText = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  Schema.brand("MessageText"),
);
export type MessageText = typeof MessageText.Type;

export const CashuTokenText = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.makeFilter((value) => parseCashuToken(value) !== null, {
    expected: "a parseable cashu token",
  }),
).pipe(Schema.brand("CashuTokenText"));
export type CashuTokenText = typeof CashuTokenText.Type;

const PaymentRequestPayloadJson = Schema.fromJsonString(
  Schema.Struct({
    mint: Schema.String,
    unit: Schema.String,
    proofs: Schema.NonEmptyArray(Schema.Unknown),
  }),
);
const decodePaymentRequestPayloadJson = Schema.decodeUnknownOption(
  PaymentRequestPayloadJson,
);

/** A NUT-18 payment payload, the `{id, memo, mint, unit, proofs}` JSON a payer sends. */
export const PaymentRequestPayloadText = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.makeFilter(
    (value) => Option.isSome(decodePaymentRequestPayloadJson(value)),
    { expected: "a NUT-18 payment payload" },
  ),
).pipe(Schema.brand("PaymentRequestPayloadText"));
export type PaymentRequestPayloadText = typeof PaymentRequestPayloadText.Type;

const PrivateImageFields = {
  url: Schema.Trimmed.check(Schema.isNonEmpty()),
  fileType: Schema.Trimmed.check(Schema.isNonEmpty()),
  encryptionAlgorithm: Schema.Literal("aes-gcm"),
  key: Schema.String.check(Schema.isPattern(LOWERCASE_HEX_64)),
  nonce: Schema.String.check(Schema.isPattern(LOWERCASE_HEX_24)),
  encryptedSha256: Schema.String.check(Schema.isPattern(LOWERCASE_HEX_64)),
  originalSha256: Schema.String.check(Schema.isPattern(LOWERCASE_HEX_64)),
  encryptedSize: Schema.Int.check(Schema.isGreaterThan(0)),
  width: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  height: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  fileName: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty())),
  storageEncoding: Schema.Literals(["base64", "raw"]),
};

// Images carry both dimensions, PDFs neither; a lone dimension is invalid.
export class PrivateImage extends Schema.Class<PrivateImage>("PrivateImage")(
  Schema.Struct(PrivateImageFields).check(
    Schema.makeFilter(
      (image) =>
        (image.width === undefined) === (image.height === undefined) ||
        "width and height must be given together",
    ),
  ),
) {}

export class TextMessageDraft extends Schema.Class<TextMessageDraft>(
  "TextMessageDraft",
)({
  to: Pubkey,
  content: MessageText,
  replyTo: Schema.optional(RumorId),
  root: Schema.optional(RumorId),
  clientId: Schema.optional(ClientId),
  sentAt: Schema.optional(UnixSeconds),
}) {}

export const MAX_GROUP_RECIPIENTS = 9;

const groupDelivery = {
  recipients: Schema.Array(Pubkey).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(MAX_GROUP_RECIPIENTS),
    Schema.makeFilter((keys) => new Set(keys).size === keys.length, {
      expected: "distinct recipients",
    }),
  ),
  clientId: ClientId,
  sentAt: UnixSeconds,
  /** On retry, publish just these members' copies of the unchanged rumor. */
  retryOnly: Schema.optional(Schema.Array(Pubkey)),
};

const groupMessage = {
  ...groupDelivery,
  subject: Schema.optional(Schema.String),
  replyTo: Schema.optional(RumorId),
  root: Schema.optional(RumorId),
};

export class GroupMessageDraft extends Schema.Class<GroupMessageDraft>(
  "GroupMessageDraft",
)({ ...groupMessage, content: MessageText }) {}

export class GroupImageDraft extends Schema.Class<GroupImageDraft>(
  "GroupImageDraft",
)({ ...groupMessage, image: PrivateImage }) {}

export const GroupAction = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("edit"),
    target: RumorId,
    text: MessageText,
  }),
  Schema.Struct({
    kind: Schema.Literal("reaction"),
    target: RumorId,
    emoji: Emoji,
  }),
  Schema.Struct({ kind: Schema.Literal("retract"), target: RumorId }),
  Schema.Struct({ kind: Schema.Literal("delete"), target: RumorId }),
]);
export type GroupAction = typeof GroupAction.Type;

export class GroupActionDraft extends Schema.Class<GroupActionDraft>(
  "GroupActionDraft",
)({
  ...groupDelivery,
  action: GroupAction,
  /** The target of a reaction or deletion. Defaults to text. */
  targetKind: Schema.optional(DeletedMessageKind),
}) {}

export type GroupSendDraft =
  | GroupMessageDraft
  | GroupImageDraft
  | GroupActionDraft;

export class InvalidGroupRecipients extends Schema.TaggedError<InvalidGroupRecipients>()(
  "InvalidGroupRecipients",
  {},
) {}

export class GroupMessageReceipt extends Schema.TaggedClass<GroupMessageReceipt>()(
  "GroupMessageReceipt",
  {
    rumorId: RumorId,
    copies: Schema.Array(
      Schema.Struct({ recipient: Pubkey, delivery: WrapDelivery }),
    ).pipe(
      Schema.withDecodingDefaultType(Effect.succeed([])),
      Schema.withConstructorDefault(Effect.succeed([])),
    ),
    /** No copies were published when a member's DM relay list was unavailable. */
    missingRelays: Schema.Array(Pubkey),
    /** All requested copies without relay acceptance, including unattempted copies. */
    failed: Schema.Array(Pubkey),
  },
) {}

export class TokenMessageDraft extends Schema.Class<TokenMessageDraft>(
  "TokenMessageDraft",
)({
  to: Pubkey,
  token: Schema.Union([CashuTokenText, PaymentRequestPayloadText]),
  /** Discovery hints in NIP-17 mode, additional recipient relays in fixed mode. */
  recipientRelays: Schema.optional(Schema.Array(RelayUrl)),
  /** Only for a NUT-18 payload. The request's Nostr transport must name `to`. */
  paymentRequestNprofile: Schema.optional(Schema.String),
  replyTo: Schema.optional(RumorId),
  root: Schema.optional(RumorId),
  clientId: Schema.optional(ClientId),
  sentAt: Schema.optional(UnixSeconds),
}) {}

export class ImageMessageDraft extends Schema.Class<ImageMessageDraft>(
  "ImageMessageDraft",
)({
  to: Pubkey,
  image: PrivateImage,
  replyTo: Schema.optional(RumorId),
  root: Schema.optional(RumorId),
  clientId: Schema.optional(ClientId),
  sentAt: Schema.optional(UnixSeconds),
}) {}

export class EditMessageDraft extends Schema.Class<EditMessageDraft>(
  "EditMessageDraft",
)({
  to: Pubkey,
  editOf: RumorId,
  content: MessageText,
  clientId: Schema.optional(ClientId),
  sentAt: Schema.optional(UnixSeconds),
}) {}

/** Asks both sides to drop a message; either participant may delete any message of the conversation. */
export class DeleteMessageDraft extends Schema.Class<DeleteMessageDraft>(
  "DeleteMessageDraft",
)({
  to: Pubkey,
  deleteOf: RumorId,
  deleteOfKind: DeletedMessageKind,
  clientId: Schema.optional(ClientId),
  sentAt: Schema.optional(UnixSeconds),
}) {}

export class ChatMessageReceipt extends Schema.TaggedClass<ChatMessageReceipt>()(
  "ChatMessageReceipt",
  {
    rumorId: RumorId,
    clientId: ClientId,
    sentAt: UnixSeconds,
    selfCopy: WrapDelivery,
    recipientCopy: WrapDelivery,
  },
) {}

export class MessageEditReceipt extends Schema.TaggedClass<MessageEditReceipt>()(
  "MessageEditReceipt",
  {
    rumorId: RumorId,
    editOf: RumorId,
    clientId: ClientId,
    sentAt: UnixSeconds,
    selfCopy: WrapDelivery,
    recipientCopy: WrapDelivery,
  },
) {}

export class MessageDeletionReceipt extends Schema.TaggedClass<MessageDeletionReceipt>()(
  "MessageDeletionReceipt",
  {
    rumorId: RumorId,
    deleteOf: RumorId,
    clientId: ClientId,
    sentAt: UnixSeconds,
    selfCopy: WrapDelivery,
    recipientCopy: WrapDelivery,
  },
) {}
