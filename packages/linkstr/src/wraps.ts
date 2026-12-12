import { getTokenMetadata } from "@cashu/cashu-ts";
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Queue,
  Result,
  Schema as S,
  SchemaGetter,
  Stream,
  type Scope,
} from "effect";
import type { Filter } from "nostr-tools";
import { decrypt } from "nostr-tools/nip44";
import * as Diag from "./diagnostics";
import * as D from "./domain";
import { WrapDropped, type DropReason, type InboxDelivery } from "./domain";
import * as Del from "./internal/delivery";
import * as I from "./internal/plainEvent";
import { nip44ConversationKey, secp256k1PublicKey } from "./internal/secp256k1";
import {
  LinkstrIdentity,
  NostrTransport,
  RelayPolicy,
  type LinkstrIdentityService,
} from "./services";

const CHAT_TEXT_KIND = 14;
const CHAT_IMAGE_KIND = 15;
const CHAT_DELETION_KIND = 5;
export interface ParsedCashuToken {
  readonly amount: number;
  readonly mint: string | null;
  readonly unit: string | null;
}
export const parseCashuToken = (rawToken: string): ParsedCashuToken | null => {
  const raw = rawToken.trim();
  if (!raw.startsWith("cashu")) return null;
  try {
    const m = getTokenMetadata(raw);
    const amount = m.amount.toNumber();
    return amount <= 0
      ? null
      : { amount, mint: m.mint.trim() || null, unit: m.unit.trim() || null };
  } catch {
    return null;
  }
};
export const extractWholeCashuToken = (text: string): string | null => {
  const c = text
    .trim()
    .replace(/^(web\+)?cashu:(\/\/)?/i, "")
    .trim();
  return parseCashuToken(c) === null ? null : c;
};
export const DeletedMessageKind = S.Literals(["text", "image"]);
export type DeletedMessageKind = typeof DeletedMessageKind.Type;
export const MessageText = I.NonEmptyTrimmed.pipe(S.brand("MessageText"));
export type MessageText = typeof MessageText.Type;
export const CashuTokenText = I.NonEmptyTrimmed.check(
  S.makeFilter((v: string) => parseCashuToken(v) !== null, {
    expected: "a parseable cashu token",
  }),
).pipe(S.brand("CashuTokenText"));
export type CashuTokenText = typeof CashuTokenText.Type;
const decodeNut18 = S.decodeUnknownOption(
  S.fromJsonString(
    S.Struct({
      mint: S.String,
      unit: S.String,
      proofs: S.NonEmptyArray(S.Unknown),
    }),
  ),
);
export const PaymentRequestPayloadText = I.NonEmptyTrimmed.check(
  S.makeFilter((v: string) => Option.isSome(decodeNut18(v)), {
    expected: "a NUT-18 payment payload",
  }),
).pipe(S.brand("PaymentRequestPayloadText"));
export type PaymentRequestPayloadText = typeof PaymentRequestPayloadText.Type;
export class PrivateImage extends S.Class<PrivateImage>("PrivateImage")(
  S.Struct({
    url: I.NonEmptyTrimmed,
    fileType: I.NonEmptyTrimmed,
    encryptionAlgorithm: S.Literal("aes-gcm"),
    key: S.String.check(S.isPattern(I.HEX_64)),
    nonce: S.String.check(S.isPattern(/^[0-9a-f]{24}$/)),
    encryptedSha256: S.String.check(S.isPattern(I.HEX_64)),
    originalSha256: S.String.check(S.isPattern(I.HEX_64)),
    encryptedSize: I.PositiveInt,
    width: S.optional(I.PositiveInt),
    height: S.optional(I.PositiveInt),
    fileName: S.optional(I.NonEmptyTrimmed),
    storageEncoding: S.Literals(["base64", "raw"]),
  }).check(
    S.makeFilter(
      (i) =>
        (i.width === undefined) === (i.height === undefined) ||
        "width and height must be given together",
    ),
  ),
) {}
const draftMeta = {
  to: D.Pubkey,
  clientId: S.optional(D.ClientId),
  sentAt: S.optional(D.UnixSeconds),
};
const replyMeta = {
  replyTo: S.optional(D.RumorId),
  root: S.optional(D.RumorId),
};
export class TextMessageDraft extends S.Class<TextMessageDraft>(
  "TextMessageDraft",
)({ ...draftMeta, ...replyMeta, content: MessageText }) {}
export class TokenMessageDraft extends S.Class<TokenMessageDraft>(
  "TokenMessageDraft",
)({
  ...draftMeta,
  ...replyMeta,
  token: S.Union([CashuTokenText, PaymentRequestPayloadText]),
  recipientRelays: S.optional(S.Array(D.RelayUrl)),
}) {}
export class ImageMessageDraft extends S.Class<ImageMessageDraft>(
  "ImageMessageDraft",
)({ ...draftMeta, ...replyMeta, image: PrivateImage }) {}
export class EditMessageDraft extends S.Class<EditMessageDraft>(
  "EditMessageDraft",
)({ ...draftMeta, editOf: D.RumorId, content: MessageText }) {}
export class DeleteMessageDraft extends S.Class<DeleteMessageDraft>(
  "DeleteMessageDraft",
)({
  ...draftMeta,
  deleteOf: D.RumorId,
  deleteOfKind: DeletedMessageKind,
}) {}
export class ChatMessageReceipt extends S.TaggedClass<ChatMessageReceipt>()(
  "ChatMessageReceipt",
  I.peerReceiptFields,
) {}
export class MessageEditReceipt extends S.TaggedClass<MessageEditReceipt>()(
  "MessageEditReceipt",
  { ...I.peerReceiptFields, editOf: D.RumorId },
) {}
export class MessageDeletionReceipt extends S.TaggedClass<MessageDeletionReceipt>()(
  "MessageDeletionReceipt",
  { ...I.peerReceiptFields, deleteOf: D.RumorId },
) {}
export class TextBody extends S.TaggedClass<TextBody>()("TextBody", {
  text: S.String,
}) {}
export class ImageBody extends S.TaggedClass<ImageBody>()("ImageBody", {
  image: PrivateImage,
}) {}
export class TokenBody extends S.TaggedClass<TokenBody>()("TokenBody", {
  token: CashuTokenText,
}) {}
export const MessageBody = S.Union([TextBody, ImageBody, TokenBody]);
export type MessageBody = typeof MessageBody.Type;
const chatMessageFields = {
  messageId: D.RumorId,
  body: MessageBody,
  replyTo: S.NullOr(D.RumorId),
  root: S.NullOr(D.RumorId),
  editOf: S.NullOr(D.RumorId),
  clientId: S.NullOr(D.ClientId),
  sentAt: D.UnixSeconds,
};
export class ChatMessageReceived extends S.TaggedClass<ChatMessageReceived>()(
  "ChatMessageReceived",
  { ...chatMessageFields, from: D.Pubkey },
) {}
export class OwnChatMessageConfirmed extends S.TaggedClass<OwnChatMessageConfirmed>()(
  "OwnChatMessageConfirmed",
  { ...chatMessageFields, to: D.Pubkey },
) {}
export class ChatMessageDeleted extends S.TaggedClass<ChatMessageDeleted>()(
  "ChatMessageDeleted",
  {
    deletionId: D.RumorId,
    deleteOf: D.RumorId,
    from: D.Pubkey,
    sentAt: D.UnixSeconds,
  },
) {}
export class OwnChatMessageDeletionConfirmed extends S.TaggedClass<OwnChatMessageDeletionConfirmed>()(
  "OwnChatMessageDeletionConfirmed",
  {
    deletionId: D.RumorId,
    deleteOf: D.RumorId,
    to: D.Pubkey,
    clientId: S.NullOr(D.ClientId),
    sentAt: D.UnixSeconds,
  },
) {}
export const ChatInboxEvent = S.Union([
  ChatMessageReceived,
  OwnChatMessageConfirmed,
  ChatMessageDeleted,
  OwnChatMessageDeletionConfirmed,
]);
export type ChatInboxEvent = typeof ChatInboxEvent.Type;
const deletedKindTag: Record<DeletedMessageKind, string> = {
  text: String(CHAT_TEXT_KIND),
  image: String(CHAT_IMAGE_KIND),
};
const chatKindTags = new Set(Object.values(deletedKindTag));
const decodePrivateImage = S.decodeUnknownResult(PrivateImage);
const isCashuTokenText = S.is(CashuTokenText);
const replyTags = (
  replyTo: D.RumorId | undefined,
  root: D.RumorId | undefined,
): I.NostrTags =>
  replyTo === undefined
    ? []
    : [
        ["e", root ?? replyTo, "", "root"],
        ["e", replyTo, "", "reply"],
      ];
type Enc<T> = (
  d: T,
  a: D.Pubkey,
  at: D.UnixSeconds,
  cid: D.ClientId,
) => I.Rumor;
const tailRumor = (
  a: D.Pubkey,
  to: D.Pubkey,
  cid: D.ClientId,
  at: D.UnixSeconds,
  kind: number,
  mid: I.NostrTags,
  content: string,
  head: I.NostrTags = [],
) =>
  I.rumorWithHash({
    pubkey: a,
    created_at: at,
    kind,
    tags: [...head, ["p", to], ["p", a], ...mid, ["client", cid]],
    content,
  });
const encodeTextRumor: Enc<TextMessageDraft> = (d, a, at, cid) =>
  I.peerRumor(
    a,
    d.to,
    cid,
    at,
    CHAT_TEXT_KIND,
    replyTags(d.replyTo, d.root),
    d.content,
  );
const encodeTokenRumor: Enc<TokenMessageDraft> = (d, a, at, cid) =>
  I.peerRumor(
    a,
    d.to,
    cid,
    at,
    CHAT_TEXT_KIND,
    replyTags(d.replyTo, d.root),
    d.token,
  );
const encodeImageRumor: Enc<ImageMessageDraft> = (d, a, at, cid) => {
  const { image: i } = d;
  return I.peerRumor(
    a,
    d.to,
    cid,
    at,
    CHAT_IMAGE_KIND,
    [
      ["file-type", i.fileType],
      ["encryption-algorithm", i.encryptionAlgorithm],
      ["decryption-key", i.key],
      ["decryption-nonce", i.nonce],
      ["x", i.encryptedSha256],
      ["ox", i.originalSha256],
      ["size", String(i.encryptedSize)],
      ...(i.width !== undefined && i.height !== undefined
        ? [["dim", `${i.width}x${i.height}`]]
        : []),
      ...(i.fileName !== undefined ? [["name", i.fileName]] : []),
      ...(i.storageEncoding === "base64" ? [["encoding", "base64"]] : []),
      ...replyTags(d.replyTo, d.root),
    ],
    i.url,
  );
};
const encodeEditRumor: Enc<EditMessageDraft> = (d, a, at, cid) =>
  tailRumor(
    a,
    d.to,
    cid,
    at,
    CHAT_TEXT_KIND,
    [["edited_from", d.editOf]],
    d.content,
  );
const encodeDeletionRumor: Enc<DeleteMessageDraft> = (d, a, at, cid) =>
  tailRumor(
    a,
    d.to,
    cid,
    at,
    CHAT_DELETION_KIND,
    [
      ["e", d.deleteOf],
      ["k", deletedKindTag[d.deleteOfKind]],
    ],
    "",
  );
const isChatDeletionRumor = (r: I.Rumor): boolean =>
  r.kind === CHAT_DELETION_KIND &&
  I.tagValues(r.tags, "k").some((v) => chatKindTags.has(v.trim()));
const resolvePeer = (
  r: I.Rumor,
  me: D.Pubkey,
): Result.Result<D.Pubkey, DropReason> => {
  const ps = I.tagValues(r.tags, "p");
  if (r.pubkey === me) {
    const peer = ps.find((c): c is D.Pubkey => c !== me && D.isPubkey(c));
    return peer === undefined
      ? Result.fail("invalid-message")
      : Result.succeed(peer);
  }
  return ps.includes(me)
    ? Result.succeed(r.pubkey)
    : Result.fail("invalid-message");
};
const extractReplyContext = (tags: I.NostrTags) => {
  const es = I.tagsNamed(tags, "e");
  let [root, replyTo, first, last]: Array<D.RumorId | null> = [
    null,
    null,
    null,
    null,
  ];
  for (const tag of es) {
    const v = tag[1]?.trim();
    if (v === undefined || !D.isRumorId(v)) continue;
    first ??= v;
    last = v;
    const m = tag[3]?.trim().toLowerCase();
    if (m === "root") root ??= v;
    if (m === "reply") replyTo ??= v;
  }
  if (replyTo === null && last !== null && es.length > 1) replyTo = last;
  return { replyTo, root: root ?? first ?? replyTo };
};
const isNestedPayload = (
  content: string,
  id: LinkstrIdentityService,
  candidates: ReadonlyArray<D.Pubkey>,
): boolean => {
  const payload = content.trim();
  if (payload.length < 132 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload))
    return false;
  for (const c of new Set(candidates)) {
    try {
      decrypt(payload, nip44ConversationKey(id.secretKey, c));
      return true;
    } catch {
      continue;
    }
  }
  return false;
};
const decodeTextBody = (
  r: I.Rumor,
  id: LinkstrIdentityService,
  peer: D.Pubkey,
  wrapPk: D.Pubkey,
): Result.Result<MessageBody, DropReason> => {
  if (r.content.trim() === "") return Result.fail("empty-message");
  if (isNestedPayload(r.content, id, [r.pubkey, peer, wrapPk]))
    return Result.fail("nested-payload");
  const c = extractWholeCashuToken(r.content);
  return Result.succeed(
    c !== null && isCashuTokenText(c)
      ? new TokenBody({ token: c })
      : new TextBody({ text: r.content }),
  );
};
const decodeImageBody = (
  r: I.Rumor,
): Result.Result<MessageBody, DropReason> => {
  const tag = (n: string) => I.firstTrimmedTagValue(r.tags, n);
  const dim = tag("dim");
  const dm = /^(\d+)x(\d+)$/i.exec(dim ?? "");
  const enc = tag("encoding");
  const size = Number.parseInt(tag("size") ?? "", 10);
  if ((dim !== null && !dm) || (enc !== null && enc !== "base64"))
    return Result.fail("invalid-image");
  const fileName = tag("name");
  return Result.match(
    decodePrivateImage({
      url: r.content.trim(),
      fileType: tag("file-type"),
      encryptionAlgorithm: tag("encryption-algorithm"),
      key: tag("decryption-key")?.toLowerCase(),
      nonce: tag("decryption-nonce")?.toLowerCase(),
      encryptedSha256: tag("x")?.toLowerCase(),
      originalSha256: tag("ox")?.toLowerCase(),
      encryptedSize: Number.isFinite(size) ? Math.trunc(size) : size,
      ...(dm ? { width: Number(dm[1]), height: Number(dm[2]) } : {}),
      ...(fileName ? { fileName } : {}),
      storageEncoding: enc === "base64" ? "base64" : "raw",
    }),
    {
      onFailure: () => Result.fail("invalid-image"),
      onSuccess: (image) => Result.succeed(new ImageBody({ image })),
    },
  );
};
const decodeChatRumor = (
  r: I.Rumor,
  id: LinkstrIdentityService,
  wrapPk: D.Pubkey,
): Result.Result<ChatInboxEvent, DropReason> => {
  const peer = resolvePeer(r, id.pubkey);
  if (Result.isFailure(peer)) return Result.fail(peer.failure);
  const editTag = I.tagsNamed(r.tags, "edited_from")[0];
  let editOf: D.RumorId | null = null;
  if (editTag !== undefined) {
    const v = editTag[1]?.trim();
    if (v === undefined || !D.isRumorId(v)) return Result.fail("invalid-edit");
    editOf = v;
  }
  const { replyTo, root } =
    editOf === null
      ? extractReplyContext(r.tags)
      : { replyTo: null, root: null };
  const body =
    r.kind === CHAT_TEXT_KIND
      ? decodeTextBody(r, id, peer.success, wrapPk)
      : r.kind === CHAT_IMAGE_KIND
        ? decodeImageBody(r)
        : Result.fail<DropReason>("unsupported-kind");
  if (Result.isFailure(body)) return Result.fail(body.failure);
  if (!D.isRumorId(r.id)) return Result.fail("invalid-message");
  const fields = {
    messageId: r.id,
    body: body.success,
    replyTo,
    root,
    editOf,
    clientId: I.clientIdFromTags(r.tags),
    sentAt: r.created_at,
  };
  return Result.succeed(
    r.pubkey === id.pubkey
      ? new OwnChatMessageConfirmed({ ...fields, to: peer.success })
      : new ChatMessageReceived({ ...fields, from: peer.success }),
  );
};
const decodeChatDeletionRumor = (
  r: I.Rumor,
  me: D.Pubkey,
): Result.Result<ChatInboxEvent, DropReason> => {
  const peer = resolvePeer(r, me);
  if (Result.isFailure(peer)) return Result.fail(peer.failure);
  const deleteOf = I.firstTrimmedTagValue(r.tags, "e");
  if (deleteOf === null || !D.isRumorId(deleteOf) || !D.isRumorId(r.id))
    return Result.fail("invalid-deletion");
  return Result.succeed(
    r.pubkey === me
      ? new OwnChatMessageDeletionConfirmed({
          deletionId: r.id,
          deleteOf,
          to: peer.success,
          clientId: I.clientIdFromTags(r.tags),
          sentAt: r.created_at,
        })
      : new ChatMessageDeleted({
          deletionId: r.id,
          deleteOf,
          from: peer.success,
          sentAt: r.created_at,
        }),
  );
};
const chatReceipt = (o: Del.PeerSendOutcome) => new ChatMessageReceipt(o);
export class Chat extends Context.Service<Chat>()("linkstr/Chat", {
  make: Effect.map(Del.makeDeliveryContext, (ctx) => ({
    sendText: (d: TextMessageDraft) =>
      Del.sendToPeer(ctx, "chat.sendText", d, {
        encode: encodeTextRumor,
        receipt: chatReceipt,
        pushMarkRecipientCopy: true,
      }),
    sendImage: (d: ImageMessageDraft) =>
      Del.sendToPeer(ctx, "chat.sendImage", d, {
        encode: encodeImageRumor,
        receipt: chatReceipt,
        pushMarkRecipientCopy: true,
      }),
    sendToken: (d: TokenMessageDraft) =>
      Del.sendToPeer(ctx, "chat.sendToken", d, {
        encode: encodeTokenRumor,
        receipt: chatReceipt,
        order: "recipientFirst",
      }),
    edit: (d: EditMessageDraft) =>
      Del.sendToPeer(ctx, "chat.edit", d, {
        encode: encodeEditRumor,
        receipt: (o) => new MessageEditReceipt({ ...o, editOf: d.editOf }),
      }),
    deleteMessage: (d: DeleteMessageDraft) =>
      Del.sendToPeer(ctx, "chat.deleteMessage", d, {
        encode: encodeDeletionRumor,
        receipt: (o) =>
          new MessageDeletionReceipt({ ...o, deleteOf: d.deleteOf }),
      }),
  })),
}) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- App messages (NIP-17 kind 24137) ---
export const APP_MESSAGE_KIND = 24137;
export const APP_MESSAGE_VALUE = "app_message";
export const AppNamespace = I.NonEmptyTrimmed.check(S.isMaxLength(64)).pipe(
  S.brand("AppNamespace"),
);
export type AppNamespace = typeof AppNamespace.Type;
export class AppMessageDraft extends S.Class<AppMessageDraft>(
  "AppMessageDraft",
)({ ...draftMeta, app: AppNamespace, content: S.String }) {}
export class AppMessageReceipt extends S.TaggedClass<AppMessageReceipt>()(
  "AppMessageReceipt",
  I.singleReceiptFields,
) {}
export class AppMessageReceived extends S.TaggedClass<AppMessageReceived>()(
  "AppMessageReceived",
  {
    messageId: D.RumorId,
    from: D.Pubkey,
    app: AppNamespace,
    content: S.String,
    clientId: S.NullOr(D.ClientId),
    sentAt: D.UnixSeconds,
  },
) {}
export const AppMessageInboxEvent = S.Union([AppMessageReceived]);
export type AppMessageInboxEvent = typeof AppMessageInboxEvent.Type;
const isAppNamespace = S.is(AppNamespace);
const encodeAppMessageRumor: Enc<AppMessageDraft> = (d, a, at, cid) =>
  I.peerRumor(
    a,
    d.to,
    cid,
    at,
    APP_MESSAGE_KIND,
    [
      ["linky", APP_MESSAGE_VALUE],
      ["app", d.app],
    ],
    d.content,
  );
const decodeAppMessageRumor = (
  r: I.Rumor,
  id: LinkstrIdentityService,
): Result.Result<AppMessageInboxEvent, DropReason> => {
  const app = I.firstTagValue(r.tags, "app");
  return r.kind !== APP_MESSAGE_KIND ||
    !I.hasTag(r.tags, "linky", APP_MESSAGE_VALUE) ||
    app === null ||
    !isAppNamespace(app) ||
    r.pubkey === id.pubkey ||
    !I.tagValues(r.tags, "p").includes(id.pubkey) ||
    !D.isRumorId(r.id)
    ? Result.fail("invalid-app-message")
    : Result.succeed(
        new AppMessageReceived({
          messageId: r.id,
          from: r.pubkey,
          app,
          content: r.content,
          clientId: I.clientIdFromTags(r.tags),
          sentAt: r.created_at,
        }),
      );
};
export class AppMessages extends Context.Service<AppMessages>()(
  "linkstr/AppMessages",
  {
    make: Effect.map(Del.makeDeliveryContext, (ctx) => ({
      send: (d: AppMessageDraft) =>
        Del.sendToRecipient(ctx, "appMessages.send", d, {
          params: { to: d.to, app: d.app, clientId: d.clientId },
          encode: encodeAppMessageRumor,
          receipt: (o) => new AppMessageReceipt(o),
        }),
    })),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
export interface AppMessageChannel<A> {
  readonly app: AppNamespace;
  readonly draft: (
    to: D.Pubkey,
    message: A,
    options?: { readonly clientId?: D.ClientId },
  ) => AppMessageDraft;
  readonly decode: (event: AppMessageReceived) => Option.Option<A>;
}
export const appMessageChannel = <A, I>(
  app: AppNamespace,
  schema: S.Codec<A, I>,
): AppMessageChannel<A> => {
  const json = S.fromJsonString(schema);
  const [encode, decode] = [S.encodeSync(json), S.decodeUnknownOption(json)];
  return {
    app,
    draft: (to, message, o) =>
      new AppMessageDraft({
        to,
        app,
        content: encode(message),
        ...(o?.clientId === undefined ? {} : { clientId: o.clientId }),
      }),
    decode: (e) => (e.app === app ? decode(e.content) : Option.none()),
  };
};

// --- Bank offers (NIP-17 kind 24135) ---
export const BANK_OFFER_KIND = 24135;
export const BANK_OFFER_VALUE = "bank_payment_offer";
export const BankOfferId = I.NonEmptyTrimmed.pipe(S.brand("BankOfferId"));
export type BankOfferId = typeof BankOfferId.Type;
export const BankOfferStatus = S.Literals([
  "offered",
  "accepted",
  "accepted_by_other",
  "bank_details_sent",
  "bank_paid",
  "canceled",
  "declined",
  "settled",
]);
export type BankOfferStatus = typeof BankOfferStatus.Type;
export class BankOfferDraft extends S.Class<BankOfferDraft>("BankOfferDraft")({
  ...draftMeta,
  offerId: BankOfferId,
  offerer: D.Pubkey,
  status: BankOfferStatus,
  amountText: I.NonEmptyTrimmed,
  text: I.NonEmptyTrimmed,
  amountSat: S.optional(I.PositiveInt),
  initiatedAtSec: S.optional(D.UnixSeconds),
  bankPaidAtSec: S.optional(D.UnixSeconds),
  expiresAtSec: S.optional(D.UnixSeconds),
  extensionSec: S.optional(I.PositiveInt),
  spdPayload: S.optional(I.NonEmptyTrimmed),
  currency: S.optional(S.String.check(S.isPattern(/^[A-Z]{3}$/))),
  pushMark: S.optional(S.Boolean),
}) {}
export class BankOfferReceipt extends S.TaggedClass<BankOfferReceipt>()(
  "BankOfferReceipt",
  {
    ...I.peerReceiptFields,
    offerId: BankOfferId,
    status: BankOfferStatus,
    content: S.String,
  },
) {}
const PUSH_STATUSES: ReadonlySet<BankOfferStatus> = new Set([
  "offered",
  "accepted",
  "accepted_by_other",
  "bank_details_sent",
  "bank_paid",
  "declined",
]);
const OFFERER_STATUSES: ReadonlySet<BankOfferStatus> = new Set([
  "offered",
  "accepted_by_other",
  "bank_details_sent",
  "canceled",
  "settled",
]);
export const shouldPushBankOfferStatus = (status: BankOfferStatus): boolean =>
  PUSH_STATUSES.has(status);
const snapshotFields = {
  snapshotId: D.RumorId,
  offerId: BankOfferId,
  offerer: D.Pubkey,
  status: BankOfferStatus,
  amountText: S.String,
  text: S.NullOr(S.String),
  amountSat: S.NullOr(S.Int),
  initiatedAtSec: S.NullOr(D.UnixSeconds),
  bankPaidAtSec: S.NullOr(D.UnixSeconds),
  expiresAtSec: S.NullOr(D.UnixSeconds),
  extensionSec: S.NullOr(S.Int),
  spdPayload: S.NullOr(S.String),
  currency: S.NullOr(S.String),
  statusUpdatedAtSec: S.NullOr(D.UnixSeconds),
  clientId: S.NullOr(D.ClientId),
  sentAt: D.UnixSeconds,
};
export class BankOfferSnapshotReceived extends S.TaggedClass<BankOfferSnapshotReceived>()(
  "BankOfferSnapshotReceived",
  { from: D.Pubkey, ...snapshotFields },
) {}
export class OwnBankOfferSnapshotConfirmed extends S.TaggedClass<OwnBankOfferSnapshotConfirmed>()(
  "OwnBankOfferSnapshotConfirmed",
  { to: D.Pubkey, ...snapshotFields },
) {}
export const BankOfferInboxEvent = S.Union([
  BankOfferSnapshotReceived,
  OwnBankOfferSnapshotConfirmed,
]);
export type BankOfferInboxEvent = typeof BankOfferInboxEvent.Type;
interface BankOfferContent {
  offerId: BankOfferId;
  offerer: D.Pubkey;
  status: BankOfferStatus;
  amountText: string;
  text: string;
  statusUpdatedAtSec: D.UnixSeconds | null;
  initiatedAtSec: D.UnixSeconds | null;
  bankPaidAtSec: D.UnixSeconds | null;
  expiresAtSec: D.UnixSeconds | null;
  extensionSec: number | null;
  amountSat: number | null;
  spdPayload: string | null;
  currency: string | null;
}
const opt = <V>(v: V | null) => (v === null ? undefined : v);
// Key order is part of the wire format.
export const encodeBankOfferContent = (c: BankOfferContent): string =>
  JSON.stringify({
    amountText: c.amountText,
    offerId: c.offerId,
    offererPublicKey: c.offerer,
    status: c.status,
    statusUpdatedAtSec: opt(c.statusUpdatedAtSec),
    text: c.text,
    type: "linky.bank_payment_offer",
    version: 1,
    initiatedAtSec: opt(c.initiatedAtSec),
    bankPaidAtSec: opt(c.bankPaidAtSec),
    expiresAtSec: opt(c.expiresAtSec),
    extensionSec: opt(c.extensionSec),
    amountSat: opt(c.amountSat),
    spdPayload: opt(c.spdPayload),
    currency: opt(c.currency),
  });
const encodeBankOfferRumor: Enc<BankOfferDraft> = (d, a, at, cid) =>
  I.peerRumor(
    a,
    d.to,
    cid,
    at,
    BANK_OFFER_KIND,
    [
      ["offer", d.offerId],
      ["offerer", d.offerer],
      ["linky", BANK_OFFER_VALUE],
      ["status", d.status],
    ],
    encodeBankOfferContent({
      ...d,
      statusUpdatedAtSec: at,
      initiatedAtSec: d.initiatedAtSec ?? (d.status === "offered" ? at : null),
      bankPaidAtSec: d.bankPaidAtSec ?? (d.status === "bank_paid" ? at : null),
      expiresAtSec: d.expiresAtSec ?? null,
      extensionSec: d.extensionSec ?? null,
      amountSat: d.amountSat ?? null,
      spdPayload: d.spdPayload ?? null,
      currency: d.currency ?? null,
    }),
  );
const [isBankOfferId, isBankOfferStatus, isPositiveInt] = [
  S.is(BankOfferId),
  S.is(BankOfferStatus),
  S.is(I.PositiveInt),
];
const decodeJsonRecord = S.decodeUnknownOption(
  S.fromJsonString(S.Record(S.String, S.Unknown)),
);
const trimmed = (v: unknown) =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
const posInt = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
  const n = Math.trunc(v);
  return isPositiveInt(n) ? n : null;
};
const unixSec = (v: unknown): D.UnixSeconds | null => {
  const n = posInt(v);
  return n !== null && D.isUnixSeconds(n) ? n : null;
};
const decodeBankOfferRumor = (
  rumor: I.Rumor,
  me: D.Pubkey,
): Result.Result<BankOfferInboxEvent, DropReason> => {
  const fail = (): Result.Result<BankOfferInboxEvent, DropReason> =>
    Result.fail("invalid-bank-offer");
  const ps = I.tagValues(rumor.tags, "p");
  if (
    rumor.kind !== BANK_OFFER_KIND ||
    !I.hasTag(rumor.tags, "linky", BANK_OFFER_VALUE) ||
    !ps.includes(me) ||
    !D.isRumorId(rumor.id)
  )
    return fail();
  const r = Option.getOrNull(decodeJsonRecord(rumor.content));
  if (r === null || r.type !== "linky.bank_payment_offer") return fail();
  const [offerId, amountText] = [trimmed(r.offerId), trimmed(r.amountText)];
  const offerer =
    trimmed(r.offererPublicKey) ??
    I.firstTrimmedTagValue(rumor.tags, "offerer");
  if (
    offerId === null ||
    !isBankOfferId(offerId) ||
    amountText === null ||
    !isBankOfferStatus(r.status) ||
    offerer === null ||
    !D.isPubkey(offerer) ||
    !ps.includes(offerer) ||
    (OFFERER_STATUSES.has(r.status)
      ? rumor.pubkey !== offerer
      : rumor.pubkey === offerer) ||
    (rumor.pubkey !== me && rumor.pubkey !== offerer && offerer !== me)
  )
    return fail();
  const snap = {
    snapshotId: rumor.id,
    offerId,
    offerer,
    status: r.status,
    amountText,
    text: trimmed(r.text),
    amountSat: posInt(r.amountSat),
    initiatedAtSec: unixSec(r.initiatedAtSec),
    bankPaidAtSec: unixSec(r.bankPaidAtSec),
    expiresAtSec: unixSec(r.expiresAtSec),
    extensionSec: posInt(r.extensionSec),
    spdPayload: trimmed(r.spdPayload),
    currency: trimmed(r.currency),
    statusUpdatedAtSec: unixSec(r.statusUpdatedAtSec),
    clientId: I.clientIdFromTags(rumor.tags, true),
    sentAt: rumor.created_at,
  };
  if (rumor.pubkey !== me)
    return Result.succeed(
      new BankOfferSnapshotReceived({ from: rumor.pubkey, ...snap }),
    );
  const to = ps.filter((v) => v !== rumor.pubkey).find(D.isPubkey);
  return to === undefined
    ? fail()
    : Result.succeed(new OwnBankOfferSnapshotConfirmed({ to, ...snap }));
};
export class BankOffers extends Context.Service<BankOffers>()(
  "linkstr/BankOffers",
  {
    make: Effect.map(Del.makeDeliveryContext, (ctx) => ({
      send: (d: BankOfferDraft) =>
        Del.sendToPeer(ctx, "bankOffers.send", d, {
          encode: encodeBankOfferRumor,
          pushMarkRecipientCopy:
            d.pushMark ?? shouldPushBankOfferStatus(d.status),
          order:
            d.status === "bank_details_sent" ? "selfFirst" : "recipientFirst",
          receipt: (o, rumor) =>
            new BankOfferReceipt({
              ...o,
              offerId: d.offerId,
              status: d.status,
              content: rumor.content,
            }),
        }),
    })),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Payment notices (NIP-17 kind 24133) ---
const PAYMENT_NOTICE_KIND = 24133;
const PAYMENT_NOTICE_VALUE = "payment_notice";
export const PaymentNoticeContext = S.Literal("bank_payment_offer");
export type PaymentNoticeContext = typeof PaymentNoticeContext.Type;
export class PaymentNoticeDraft extends S.Class<PaymentNoticeDraft>(
  "PaymentNoticeDraft",
)({
  to: D.Pubkey,
  context: S.optional(PaymentNoticeContext),
  offerId: S.optional(I.NonEmptyTrimmed),
  clientId: S.optional(D.ClientId),
}) {}
export class PaymentNoticeReceipt extends S.TaggedClass<PaymentNoticeReceipt>()(
  "PaymentNoticeReceipt",
  I.singleReceiptFields,
) {}
export class PaymentNoticeReceived extends S.TaggedClass<PaymentNoticeReceived>()(
  "PaymentNoticeReceived",
  {
    noticeId: D.RumorId,
    from: D.Pubkey,
    context: S.NullOr(PaymentNoticeContext),
    offerId: S.NullOr(I.NonEmptyTrimmed),
    sentAt: D.UnixSeconds,
  },
) {}
export const PaymentNoticeInboxEvent = S.Union([PaymentNoticeReceived]);
export type PaymentNoticeInboxEvent = typeof PaymentNoticeInboxEvent.Type;
const encodePaymentNoticeRumor: Enc<PaymentNoticeDraft> = (d, a, at, cid) =>
  I.peerRumor(
    a,
    d.to,
    cid,
    at,
    PAYMENT_NOTICE_KIND,
    [
      ["linky", PAYMENT_NOTICE_VALUE],
      ...(d.context === undefined ? [] : [["context", d.context]]),
      ...(d.offerId === undefined ? [] : [["offer", d.offerId]]),
    ],
    PAYMENT_NOTICE_VALUE,
  );
const decodePaymentNoticeRumor = (
  r: I.Rumor,
  id: LinkstrIdentityService,
): Result.Result<PaymentNoticeInboxEvent, DropReason> =>
  r.kind !== PAYMENT_NOTICE_KIND ||
  !I.hasTag(r.tags, "linky", PAYMENT_NOTICE_VALUE) ||
  r.pubkey === id.pubkey ||
  !I.tagValues(r.tags, "p").includes(id.pubkey) ||
  !D.isRumorId(r.id)
    ? Result.fail("invalid-notice")
    : Result.succeed(
        new PaymentNoticeReceived({
          noticeId: r.id,
          from: r.pubkey,
          context:
            I.firstTagValue(r.tags, "context") === "bank_payment_offer"
              ? "bank_payment_offer"
              : null,
          offerId: I.firstTrimmedTagValue(r.tags, "offer"),
          sentAt: r.created_at,
        }),
      );
export class PaymentNotices extends Context.Service<PaymentNotices>()(
  "linkstr/PaymentNotices",
  {
    make: Effect.map(Del.makeDeliveryContext, (ctx) => ({
      send: (d: PaymentNoticeDraft) =>
        Del.sendToRecipient(ctx, "paymentNotices.send", d, {
          encode: encodePaymentNoticeRumor,
          pushMark: true,
          receipt: (o) => new PaymentNoticeReceipt(o),
        }),
    })),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Reactions & retractions (NIP-17 kinds 7 & 5) ---
const REACTION_KIND = 7;
const RETRACTION_KIND = 5;
export const Emoji = I.NonEmptyTrimmed.check(S.isMaxLength(32)).pipe(
  S.brand("Emoji"),
);
export type Emoji = typeof Emoji.Type;
export const TargetKind = S.Literals(["text", "image"]);
export type TargetKind = typeof TargetKind.Type;
export class ReactionDraft extends S.Class<ReactionDraft>("ReactionDraft")({
  ...draftMeta,
  target: D.RumorId,
  targetKind: TargetKind,
  targetAuthor: D.Pubkey,
  emoji: Emoji,
}) {}
export class RetractionDraft extends S.Class<RetractionDraft>(
  "RetractionDraft",
)({
  to: D.Pubkey,
  reactionIds: S.NonEmptyArray(D.RumorId),
  clientId: S.optional(D.ClientId),
}) {}
export class ReactionReceipt extends S.TaggedClass<ReactionReceipt>()(
  "ReactionReceipt",
  I.peerReceiptFields,
) {}
export class RetractionReceipt extends S.TaggedClass<RetractionReceipt>()(
  "RetractionReceipt",
  I.peerReceiptFields,
) {}
export class ReactionAdded extends S.TaggedClass<ReactionAdded>()(
  "ReactionAdded",
  {
    reactionId: D.RumorId,
    target: D.RumorId,
    from: D.Pubkey,
    emoji: Emoji,
    sentAt: D.UnixSeconds,
  },
) {}
export class OwnReactionConfirmed extends S.TaggedClass<OwnReactionConfirmed>()(
  "OwnReactionConfirmed",
  {
    reactionId: D.RumorId,
    target: D.RumorId,
    emoji: Emoji,
    clientId: S.NullOr(D.ClientId),
    sentAt: D.UnixSeconds,
  },
) {}
export class ReactionRetracted extends S.TaggedClass<ReactionRetracted>()(
  "ReactionRetracted",
  {
    reactionIds: S.NonEmptyArray(D.RumorId),
    from: D.Pubkey,
    sentAt: D.UnixSeconds,
  },
) {}
export class OwnRetractionConfirmed extends S.TaggedClass<OwnRetractionConfirmed>()(
  "OwnRetractionConfirmed",
  {
    retractionId: D.RumorId,
    reactionIds: S.NonEmptyArray(D.RumorId),
    clientId: S.NullOr(D.ClientId),
    sentAt: D.UnixSeconds,
  },
) {}
export const ReactionInboxEvent = S.Union([
  ReactionAdded,
  OwnReactionConfirmed,
  ReactionRetracted,
  OwnRetractionConfirmed,
]);
export type ReactionInboxEvent = typeof ReactionInboxEvent.Type;
const isEmoji = S.is(Emoji);
const encodeReactionRumor: Enc<ReactionDraft> = (d, a, at, cid) =>
  tailRumor(
    a,
    d.to,
    cid,
    at,
    REACTION_KIND,
    [
      ["e", d.target],
      ["k", d.targetKind === "text" ? "14" : "15"],
    ],
    d.emoji,
    [["p", d.targetAuthor]],
  );
const encodeRetractionRumor: Enc<RetractionDraft> = (d, a, at, cid) =>
  tailRumor(
    a,
    d.to,
    cid,
    at,
    RETRACTION_KIND,
    d.reactionIds.map((id) => ["e", id]),
    "",
  );
const decodeReactionRumor = (
  r: I.Rumor,
  me: D.Pubkey,
): Result.Result<ReactionInboxEvent, DropReason> => {
  if (r.kind === REACTION_KIND) {
    const [target, k, emoji] = [
      I.firstTagValue(r.tags, "e"),
      I.firstTagValue(r.tags, "k"),
      r.content.trim(),
    ];
    if (
      !target ||
      !D.isRumorId(target) ||
      (k !== null && k !== "14" && k !== "15") ||
      !D.isRumorId(r.id) ||
      !isEmoji(emoji)
    )
      return Result.fail("invalid-reaction");
    const base = { reactionId: r.id, target, emoji, sentAt: r.created_at };
    return Result.succeed(
      r.pubkey === me
        ? new OwnReactionConfirmed({
            ...base,
            clientId: I.clientIdFromTags(r.tags),
          })
        : new ReactionAdded({ ...base, from: r.pubkey }),
    );
  }
  if (r.kind !== RETRACTION_KIND) return Result.fail("unsupported-kind");
  const [head, ...tail] = I.tagValues(r.tags, "e").filter(D.isRumorId);
  if (head === undefined) return Result.fail("invalid-retraction");
  const reactionIds: [typeof head, ...typeof tail] = [head, ...tail];
  if (r.pubkey !== me)
    return Result.succeed(
      new ReactionRetracted({
        reactionIds,
        from: r.pubkey,
        sentAt: r.created_at,
      }),
    );
  return D.isRumorId(r.id)
    ? Result.succeed(
        new OwnRetractionConfirmed({
          retractionId: r.id,
          reactionIds,
          clientId: I.clientIdFromTags(r.tags),
          sentAt: r.created_at,
        }),
      )
    : Result.fail("invalid-retraction");
};
export class Reactions extends Context.Service<Reactions>()(
  "linkstr/Reactions",
  {
    make: Effect.map(Del.makeDeliveryContext, (ctx) => ({
      react: (d: ReactionDraft) =>
        Del.sendToPeer(ctx, "reactions.react", d, {
          encode: encodeReactionRumor,
          receipt: (o) => new ReactionReceipt(o),
        }),
      retract: (d: RetractionDraft) =>
        Del.sendToPeer(ctx, "reactions.retract", d, {
          encode: encodeRetractionRumor,
          receipt: (o) => new RetractionReceipt(o),
        }),
    })),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Seen receipts (NIP-17 kind 24136) ---
const SEEN_RECEIPT_KIND = 24136;
const SEEN_RECEIPT_VALUE = "seen_receipt";
export class SeenReceiptDraft extends S.Class<SeenReceiptDraft>(
  "SeenReceiptDraft",
)({
  ...draftMeta,
  sinceSec: D.UnixSeconds,
  seenUpToSec: D.UnixSeconds,
  recipientFirst: S.optional(S.Boolean),
}) {}
export class SeenReceiptSendReceipt extends S.TaggedClass<SeenReceiptSendReceipt>()(
  "SeenReceiptSendReceipt",
  I.peerReceiptFields,
) {}
const seenFields = {
  receiptId: D.RumorId,
  sinceSec: D.UnixSeconds,
  seenUpToSec: D.UnixSeconds,
  sentAt: D.UnixSeconds,
};
export class SeenReceiptReceived extends S.TaggedClass<SeenReceiptReceived>()(
  "SeenReceiptReceived",
  { ...seenFields, from: D.Pubkey },
) {}
export class OwnSeenReceiptConfirmed extends S.TaggedClass<OwnSeenReceiptConfirmed>()(
  "OwnSeenReceiptConfirmed",
  { ...seenFields, to: D.Pubkey, clientId: S.NullOr(D.ClientId) },
) {}
export const SeenReceiptInboxEvent = S.Union([
  SeenReceiptReceived,
  OwnSeenReceiptConfirmed,
]);
export type SeenReceiptInboxEvent = typeof SeenReceiptInboxEvent.Type;
const encodeSeenReceiptRumor: Enc<SeenReceiptDraft> = (d, a, at, cid) =>
  I.peerRumor(
    a,
    d.to,
    cid,
    at,
    SEEN_RECEIPT_KIND,
    [
      ["linky", SEEN_RECEIPT_VALUE],
      ["since", String(d.sinceSec)],
    ],
    String(d.seenUpToSec),
  );
const decodeSeconds = (v: string | null): D.UnixSeconds | null => {
  if (v === null || !/^[1-9][0-9]{0,10}$/.test(v)) return null;
  const n = Number(v);
  return D.isUnixSeconds(n) ? n : null;
};
const decodeSeenReceiptRumor = (
  r: I.Rumor,
  me: D.Pubkey,
): Result.Result<SeenReceiptInboxEvent, DropReason> => {
  if (r.kind !== SEEN_RECEIPT_KIND) return Result.fail("unsupported-kind");
  const [seenUpToSec, sinceSec] = [
    decodeSeconds(r.content.trim()),
    decodeSeconds(I.firstTagValue(r.tags, "since")),
  ];
  if (
    !I.hasTag(r.tags, "linky", SEEN_RECEIPT_VALUE) ||
    !D.isRumorId(r.id) ||
    seenUpToSec === null ||
    sinceSec === null ||
    sinceSec >= seenUpToSec
  )
    return Result.fail("invalid-seen-receipt");
  const base = { receiptId: r.id, sinceSec, seenUpToSec, sentAt: r.created_at };
  const ps = I.tagValues(r.tags, "p");
  if (r.pubkey === me) {
    const to = ps.find((v): v is D.Pubkey => v !== me && D.isPubkey(v));
    return to === undefined
      ? Result.fail("invalid-seen-receipt")
      : Result.succeed(
          new OwnSeenReceiptConfirmed({
            ...base,
            to,
            clientId: I.clientIdFromTags(r.tags),
          }),
        );
  }
  return ps.includes(me)
    ? Result.succeed(new SeenReceiptReceived({ ...base, from: r.pubkey }))
    : Result.fail("not-addressed-to-me");
};
export class SeenReceipts extends Context.Service<SeenReceipts>()(
  "linkstr/SeenReceipts",
  {
    make: Effect.map(Del.makeDeliveryContext, (ctx) => {
      const send = (d: SeenReceiptDraft) =>
        Del.sendToPeer(ctx, "seenReceipts.send", d, {
          encode: encodeSeenReceiptRumor,
          receipt: (o) => new SeenReceiptSendReceipt(o),
          order: d.recipientFirst === true ? "recipientFirst" : "parallel",
        });
      return {
        send,
        sendLatest: (draftNow: () => SeenReceiptDraft | null) =>
          Effect.flatMap(
            Effect.suspend(() =>
              ctx.transport.connect === undefined
                ? Effect.succeed(true)
                : ctx.transport.connect(ctx.relayPolicy.writeRelays),
            ),
            (ok) => {
              const d = ok ? draftNow() : null;
              return d === null ? Effect.succeed(null) : send(d);
            },
          ),
      } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- WrapInbox ---
export interface HandledWrapStoreService {
  readonly has: (wrapId: D.WrapId) => Effect.Effect<boolean>;
  readonly record: (
    wrapId: D.WrapId,
    createdAt: D.UnixSeconds,
  ) => Effect.Effect<void>;
  readonly forgetBefore: (since: D.UnixSeconds) => Effect.Effect<void>;
}
const noneHandled: HandledWrapStoreService = {
  has: () => Effect.succeed(false),
  record: () => Effect.void,
  forgetBefore: () => Effect.void,
};
export class HandledWrapStore extends Context.Service<
  HandledWrapStore,
  HandledWrapStoreService
>()("linkstr/HandledWrapStore") {
  static readonly inMemory: Layer.Layer<HandledWrapStore> = Layer.sync(
    HandledWrapStore,
    () => {
      const m = new Map<D.WrapId, D.UnixSeconds>();
      return {
        has: (id) => Effect.sync(() => m.has(id)),
        record: (id, at) => Effect.sync(() => void m.set(id, at)),
        forgetBefore: (s) =>
          Effect.sync(() =>
            m.forEach((at, id) => void (at < s && m.delete(id))),
          ),
      };
    },
  );
  static readonly orNone: Effect.Effect<HandledWrapStoreService> = Effect.map(
    Effect.serviceOption(HandledWrapStore),
    Option.getOrElse(() => noneHandled),
  );
}
export interface InboxCursorStoreService {
  readonly load: Effect.Effect<D.UnixSeconds | null>;
  readonly save: (cursor: D.UnixSeconds) => Effect.Effect<void>;
}
export class InboxCursorStore extends Context.Service<
  InboxCursorStore,
  InboxCursorStoreService
>()("linkstr/InboxCursorStore") {
  static readonly inMemory: Layer.Layer<InboxCursorStore> = Layer.sync(
    InboxCursorStore,
    () => {
      let c: D.UnixSeconds | null = null;
      return {
        load: Effect.sync(() => c),
        save: (n) => Effect.sync(() => void (c = n)),
      };
    },
  );
  static fromStringStorage(
    storage: I.StringStorage,
    key: string,
  ): Layer.Layer<InboxCursorStore> {
    return Layer.sync(InboxCursorStore, () => {
      const slot = I.stringStorageSlot<D.UnixSeconds>(storage, key, {
        decode: (r) => {
          const n = Number(r);
          return Number.isInteger(n) && n > 0 ? D.UnixSeconds.make(n) : null;
        },
        encode: String,
      });
      return {
        load: Effect.sync(slot.read),
        save: (c) => Effect.sync(() => slot.write(c)),
      };
    });
  }
}
interface AuthenticatedWrap {
  readonly wrap: I.SignedWrapEvent;
  readonly rumor: I.Rumor;
}
const decodeWrapResult = S.decodeUnknownResult(I.SignedWrapEvent);
const authenticateWrap = (
  input: unknown,
  id: LinkstrIdentityService,
  sealKey?: Del.SealKey,
): Result.Result<AuthenticatedWrap, WrapDropped> => {
  const d = decodeWrapResult(input);
  if (Result.isFailure(d))
    return Result.fail(
      new WrapDropped({ wrapId: null, reason: "malformed-wrap" }),
    );
  const wrap = d.success;
  if (!I.tagValues(wrap.tags, "p").includes(id.pubkey))
    return Result.fail(
      new WrapDropped({ wrapId: wrap.id, reason: "not-addressed-to-me" }),
    );
  return Del.unwrapToRumor(wrap, id.secretKey, sealKey).pipe(
    Result.map((rumor) => ({ wrap, rumor })),
    Result.mapError((reason) => new WrapDropped({ wrapId: wrap.id, reason })),
  );
};
export type WrapInboxEvent =
  | AppMessageInboxEvent
  | BankOfferInboxEvent
  | ReactionInboxEvent
  | ChatInboxEvent
  | PaymentNoticeInboxEvent
  | SeenReceiptInboxEvent
  | WrapDropped;
type DecodedWrapEvent =
  | {
      readonly event: WrapDropped;
      readonly rumorKind: null;
      readonly wrap: null;
    }
  | {
      readonly event: WrapInboxEvent;
      readonly rumorKind: number;
      readonly wrap: I.SignedWrapEvent;
    };
const routeRumor = (
  wrap: I.SignedWrapEvent,
  r: I.Rumor,
  id: LinkstrIdentityService,
): WrapInboxEvent => {
  const res: Result.Result<WrapInboxEvent, DropReason> =
    r.kind === CHAT_TEXT_KIND || r.kind === CHAT_IMAGE_KIND
      ? decodeChatRumor(r, id, wrap.pubkey)
      : r.kind === REACTION_KIND || r.kind === RETRACTION_KIND
        ? isChatDeletionRumor(r)
          ? decodeChatDeletionRumor(r, id.pubkey)
          : decodeReactionRumor(r, id.pubkey)
        : r.kind === PAYMENT_NOTICE_KIND
          ? decodePaymentNoticeRumor(r, id)
          : r.kind === SEEN_RECEIPT_KIND
            ? decodeSeenReceiptRumor(r, id.pubkey)
            : r.kind === APP_MESSAGE_KIND
              ? decodeAppMessageRumor(r, id)
              : r.kind === BANK_OFFER_KIND
                ? decodeBankOfferRumor(r, id.pubkey)
                : Result.fail("unsupported-kind");
  return Result.match(res, {
    onFailure: (reason) => new WrapDropped({ wrapId: wrap.id, reason }),
    onSuccess: (event) => event,
  });
};
const decodeWrapEvent = (
  raw: unknown,
  id: LinkstrIdentityService,
  sealKey?: Del.SealKey,
): DecodedWrapEvent =>
  Result.match(authenticateWrap(raw, id, sealKey), {
    onFailure: (event) => ({ event, rumorKind: null, wrap: null }),
    onSuccess: ({ rumor, wrap }) => ({
      event: routeRumor(wrap, rumor, id),
      rumorKind: rumor.kind,
      wrap,
    }),
  });
export const decodeWrapForIdentity = (
  raw: unknown,
  sk: D.NostrSecretKey,
): WrapInboxEvent =>
  decodeWrapEvent(raw, {
    pubkey: D.Pubkey.make(secp256k1PublicKey(sk)),
    secretKey: sk,
  }).event;
export interface DeliveredInboxEvent {
  readonly wrapId: D.WrapId | null;
  readonly delivery: InboxDelivery;
  readonly event: WrapInboxEvent;
  readonly ack: Effect.Effect<void>;
  readonly ackForNow: Effect.Effect<void>;
}
export interface WrapInboxOptions {
  readonly since?: D.UnixSeconds;
  readonly resubscribeDelay?: Duration.Duration;
}
export interface WrapFetchOptions {
  readonly extraRelays?: ReadonlyArray<D.RelayUrl>;
  readonly timeout?: Duration.Input;
}
export interface WrapInboxFeed {
  readonly events: Stream.Stream<DeliveredInboxEvent>;
  readonly caughtUp: Effect.Effect<void>;
}
export const NIP59_BACKDATE_MARGIN_SECONDS = 2 * 24 * 60 * 60;
export const MAX_BACKFILL_AGE_SECONDS = 30 * 24 * 60 * 60;
const BACKFILL_PAGE_LIMIT = 200;
const MAX_FAILED_WALK_ATTEMPTS = 3;
const wrapIdOf = (raw: unknown): D.WrapId | null =>
  Predicate.isObject(raw) && S.is(D.WrapId)(raw.id) ? raw.id : null;
const createdAtOf = (raw: unknown): number | null =>
  Predicate.isObject(raw) &&
  typeof raw.created_at === "number" &&
  Number.isInteger(raw.created_at)
    ? raw.created_at
    : null;
const FINAL_DROP_REASONS: ReadonlySet<DropReason> = new Set([
  "unwrap-failed",
  "invalid-seal",
  "malformed-rumor",
  "sender-forged",
  "forged-rumor-id",
]);
const makeWrapInbox = Effect.gen(function* () {
  const [identity, transport, relayPolicy, cursorStore, handledWraps, ins] = [
    yield* LinkstrIdentity,
    yield* NostrTransport,
    yield* RelayPolicy,
    yield* InboxCursorStore,
    yield* HandledWrapStore.orNone,
    yield* Diag.Inspector.orNoop,
  ];
  const sealKey = Del.makeSealKeys(identity.secretKey);
  const wrapFilter = (w: Filter): Filter => ({
    kinds: [1059],
    "#p": [identity.pubkey],
    ...w,
  });
  const fetchWrapEvent = (
    wrapId: D.WrapId,
    o?: WrapFetchOptions,
  ): Effect.Effect<
    WrapInboxEvent | null,
    D.AllRelaysUnreachable | D.NoReadRelaysConfigured
  > => {
    const fetched = Effect.gen(function* () {
      const relays = [
        ...new Set([...relayPolicy.readRelays, ...(o?.extraRelays ?? [])]),
      ];
      if (relays.length === 0) return yield* new D.NoReadRelaysConfigured();
      const { events } = yield* Del.fetchRawEvents(
        transport,
        relays,
        wrapFilter({ ids: [wrapId], limit: 1 }),
      );
      const dec = events
        .filter((r) => wrapIdOf(r) === wrapId)
        .map((r) => decodeWrapEvent(r, identity, sealKey));
      const hit =
        dec.find(({ event }) => event._tag !== "WrapDropped") ?? dec[0] ?? null;
      return { result: hit?.event ?? null, eventIds: hit ? [wrapId] : [] };
    });
    const empty: Del.InspectedPlainResult<WrapInboxEvent | null> = {
      result: null,
      eventIds: [],
    };
    return (
      o?.timeout === undefined
        ? fetched
        : Effect.timeoutOrElse(fetched, {
            duration: o.timeout,
            orElse: () => Effect.succeed(empty),
          })
    ).pipe(
      Del.inspectPlainOperation(ins, "inbox.fetchWrapEvent", { wrapId, ...o }),
    );
  };
  const open = (
    o?: WrapInboxOptions,
  ): Effect.Effect<WrapInboxFeed, D.NoReadRelaysConfigured, Scope.Scope> =>
    Effect.gen(function* () {
      const relays = relayPolicy.readRelays;
      if (relays.length === 0) return yield* new D.NoReadRelaysConfigured();
      const resubDelay = o?.resubscribeDelay ?? Duration.seconds(5);
      let cursor: D.UnixSeconds | null =
        (yield* cursorStore.load) ?? o?.since ?? null;
      const since = Math.max(
        (cursor ?? 0) - NIP59_BACKDATE_MARGIN_SECONDS,
        (yield* I.nowSeconds) - MAX_BACKFILL_AGE_SECONDS,
        0,
      );
      if (D.isUnixSeconds(since))
        yield* handledWraps.forgetBefore(D.UnixSeconds.make(since));
      let [newestConfirmed, outstanding, closed] = [0, 0, false];
      const walking = new Set<D.RelayUrl>(relays);
      const unresolved = new Map<D.RelayUrl, number>();
      const caughtUp = yield* Deferred.make<void>();
      yield* Effect.addFinalizer(() => Effect.sync(() => void (closed = true)));
      const rawWraps = yield* I.acquireStreamQueue(
        Queue.unbounded<
          { readonly delivery: InboxDelivery; readonly raw: unknown },
          Cause.Done
        >(),
      );
      const seenWrapIds = I.makeSeenWrapIds(I.DEFAULT_SEEN_WRAP_IDS_CAPACITY);
      const arrive = (delivery: InboxDelivery, raw: unknown) => {
        if (Queue.offerUnsafe(rawWraps, { delivery, raw })) outstanding++;
      };
      const advance = Effect.suspend(() => {
        if (closed || outstanding > 0 || walking.size > 0) return Effect.void;
        Deferred.doneUnsafe(caughtUp, Exit.void);
        const confirmed = Math.min(newestConfirmed, ...unresolved.values());
        if (confirmed <= (cursor ?? 0)) return Effect.void;
        cursor = D.UnixSeconds.make(confirmed);
        return cursorStore.save(cursor);
      });
      const settle = (at: number | null) =>
        Effect.gen(function* () {
          if (at !== null)
            newestConfirmed = Math.max(
              newestConfirmed,
              Math.min(at, yield* I.nowSeconds),
            );
          outstanding--;
          yield* advance;
        });
      const confirmations = (
        wrapAt: number | null,
        handled: {
          readonly wrapId: D.WrapId;
          readonly createdAt: number;
        } | null,
      ): Pick<DeliveredInboxEvent, "ack" | "ackForNow"> => {
        let done = false;
        const confirm = (forGood: boolean) =>
          Effect.suspend(() => {
            if (done) return Effect.void;
            done = true;
            const rec =
              forGood && handled !== null
                ? Effect.flatMap(I.nowSeconds, (now) => {
                    const at = Math.min(handled.createdAt, now);
                    return D.isUnixSeconds(at)
                      ? handledWraps.record(handled.wrapId, at)
                      : Effect.void;
                  })
                : Effect.void;
            return Effect.andThen(rec, settle(wrapAt));
          });
        return { ack: confirm(true), ackForNow: confirm(false) };
      };
      const walkBack = (relay: D.RelayUrl) =>
        Effect.gen(function* () {
          walking.add(relay);
          const delivered = new Set<string>();
          let until: number | null = null;
          let [limit, largestPage, bound] = [
            BACKFILL_PAGE_LIMIT,
            0,
            Number.POSITIVE_INFINITY,
          ];
          for (;;) {
            const page = yield* transport.fetch(
              relay,
              wrapFilter({
                since,
                ...(until === null ? {} : { until }),
                limit,
              }),
            );
            largestPage = Math.max(largestPage, page.length);
            for (const raw of page) {
              if (delivered.has(raw.id)) continue;
              delivered.add(raw.id);
              arrive("backfill", raw);
            }
            const times = page
              .map((r) => r.created_at)
              .filter(Number.isInteger);
            if (times.length === 0) break;
            const oldest = Math.min(...times);
            if (until !== null && oldest >= until) {
              if (page.length === largestPage) {
                if (limit === BACKFILL_PAGE_LIMIT) {
                  limit *= 2;
                  continue;
                }
                bound = Math.min(bound, until);
                unresolved.set(
                  relay,
                  Math.min(unresolved.get(relay) ?? bound, bound),
                );
              }
              until--;
            } else until = oldest;
            limit = BACKFILL_PAGE_LIMIT;
            if (until < since) break;
          }
          if (Number.isFinite(bound)) unresolved.set(relay, bound);
          else unresolved.delete(relay);
          walking.delete(relay);
          yield* advance;
        });
      const subAndWalk = (relay: D.RelayUrl) =>
        Effect.gen(function* () {
          const sub = yield* Deferred.make<void>();
          let eose = false;
          const live = transport.subscribe(
            relay,
            [wrapFilter({ since, limit: 1 })],
            (e) => arrive(eose ? "live" : "backfill", e),
            {
              onEose: () => {
                eose = true;
                Deferred.doneUnsafe(sub, Exit.void);
              },
            },
          );
          const bf = Deferred.await(sub).pipe(
            Effect.andThen(walkBack(relay)),
            Effect.andThen(Effect.never),
          );
          yield* Effect.raceFirst(live, bf);
        });
      yield* Effect.forEach(relays, (relay) => {
        let failedAttempts = 0;
        const after = Effect.suspend(() => {
          if (!walking.has(relay)) {
            failedAttempts = 0;
            return Effect.void;
          }
          if (++failedAttempts < MAX_FAILED_WALK_ATTEMPTS) return Effect.void;
          walking.delete(relay);
          ins.emit(
            () =>
              new Diag.InboxWalkGivenUp(
                { relay, failedAttempts },
                { disableChecks: true },
              ),
          );
          return advance;
        });
        return Effect.forkScoped(
          I.resubscribeForever(
            Effect.andThen(Effect.exit(subAndWalk(relay)), after),
            resubDelay,
          ),
        );
      });
      return {
        events: Stream.fromQueue(rawWraps).pipe(
          Stream.mapEffect(({ delivery, raw }) =>
            Effect.gen(function* () {
              const id = wrapIdOf(raw);
              if (
                id !== null &&
                (seenWrapIds.has(id) || (yield* handledWraps.has(id)))
              ) {
                ins.emit(
                  () =>
                    new Diag.InboxWrapDeduped(
                      { wrapId: id },
                      { disableChecks: true },
                    ),
                );
                yield* settle(null);
                return Option.none<DeliveredInboxEvent>();
              }
              const dec = decodeWrapEvent(raw, identity, sealKey);
              let wrapId: D.WrapId | null;
              let wrapAt: number | null = null;
              let handled: {
                readonly wrapId: D.WrapId;
                readonly createdAt: number;
              } | null = null;
              if (dec.wrap === null) {
                wrapId = dec.event.wrapId;
                const at = createdAtOf(raw);
                if (
                  wrapId !== null &&
                  at !== null &&
                  FINAL_DROP_REASONS.has(dec.event.reason)
                )
                  handled = { wrapId, createdAt: at };
              } else {
                wrapId = dec.wrap.id;
                wrapAt = dec.wrap.created_at;
                seenWrapIds.add(wrapId);
                if (dec.event._tag !== "WrapDropped")
                  handled = { wrapId, createdAt: wrapAt };
              }
              ins.emit(
                () =>
                  new Diag.InboxRouted(
                    {
                      wrapId,
                      rumorKind: dec.rumorKind,
                      delivery,
                      event: I.redactInspectorSecrets(dec.event),
                    },
                    { disableChecks: true },
                  ),
              );
              return Option.some({
                wrapId,
                delivery,
                event: dec.event,
                ...confirmations(wrapAt, handled),
              });
            }),
          ),
          Stream.filter(Option.isSome),
          Stream.map(({ value }) => value),
        ),
        caughtUp: Deferred.await(caughtUp),
      };
    });
  return { fetchWrapEvent, open } as const;
});
export class WrapInbox extends Context.Service<WrapInbox>()(
  "linkstr/WrapInbox",
  { make: makeWrapInbox },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Outbox ---
export const OutboxJobId = I.NonEmptyTrimmed.pipe(S.brand("OutboxJobId"));
export type OutboxJobId = typeof OutboxJobId.Type;
export const OutboxRef = I.NonEmptyTrimmed.pipe(S.brand("OutboxRef"));
export type OutboxRef = typeof OutboxRef.Type;
const op = <T extends string, Dr extends S.Top>(tag: T, draft: Dr) =>
  S.TaggedStruct(tag, { draft });
export const ChatTextOperation = op("chat.text", TextMessageDraft);
export type ChatTextOperation = typeof ChatTextOperation.Type;
export const ChatTokenOperation = op("chat.token", TokenMessageDraft);
export type ChatTokenOperation = typeof ChatTokenOperation.Type;
export const ChatImageOperation = op("chat.image", ImageMessageDraft);
export type ChatImageOperation = typeof ChatImageOperation.Type;
export const ChatEditOperation = op("chat.edit", EditMessageDraft);
export type ChatEditOperation = typeof ChatEditOperation.Type;
export const ChatDeleteOperation = op("chat.delete", DeleteMessageDraft);
export type ChatDeleteOperation = typeof ChatDeleteOperation.Type;
export const ReactionOperation = op("reaction", ReactionDraft);
export type ReactionOperation = typeof ReactionOperation.Type;
export const AppMessageOperation = op("appMessage", AppMessageDraft);
export type AppMessageOperation = typeof AppMessageOperation.Type;
export const OutboxOperation = S.Union([
  ChatTextOperation,
  ChatTokenOperation,
  ChatImageOperation,
  ChatEditOperation,
  ChatDeleteOperation,
  ReactionOperation,
  AppMessageOperation,
]);
export type OutboxOperation = typeof OutboxOperation.Type;
export class EnqueueReceipt extends S.TaggedClass<EnqueueReceipt>()(
  "EnqueueReceipt",
  {
    jobId: OutboxJobId,
    ref: OutboxRef,
    rumorId: D.RumorId,
    clientId: D.ClientId,
    sentAt: D.UnixSeconds,
  },
) {}
export const OutboxReceipt = S.Union([
  ChatMessageReceipt,
  MessageEditReceipt,
  MessageDeletionReceipt,
  ReactionReceipt,
  AppMessageReceipt,
]);
export type OutboxReceipt = typeof OutboxReceipt.Type;
export const OutboxFailureReason = S.Literals([
  "identity-changed",
  "unexpected-error",
]);
export type OutboxFailureReason = typeof OutboxFailureReason.Type;
export class OutboxJobSucceeded extends S.TaggedClass<OutboxJobSucceeded>()(
  "OutboxJobSucceeded",
  { jobId: OutboxJobId, ref: OutboxRef, receipt: OutboxReceipt },
) {}
export class OutboxJobFailed extends S.TaggedClass<OutboxJobFailed>()(
  "OutboxJobFailed",
  {
    jobId: OutboxJobId,
    ref: OutboxRef,
    reason: OutboxFailureReason,
    detail: S.String,
  },
) {}
export const OutboxResult = S.Union([OutboxJobSucceeded, OutboxJobFailed]);
export type OutboxResult = typeof OutboxResult.Type;
export const OutboxJobState = S.Union([
  S.TaggedStruct("queued", {}),
  S.TaggedStruct("awaiting-ack", { result: OutboxResult }),
]);
export type OutboxJobState = typeof OutboxJobState.Type;
export class StoredOutboxJob extends S.Class<StoredOutboxJob>(
  "StoredOutboxJob",
)({
  jobId: OutboxJobId,
  ref: OutboxRef,
  operation: OutboxOperation,
  pubkey: D.Pubkey,
  enqueuedAt: D.UnixSeconds,
  state: OutboxJobState,
}) {}
const RECEIPT_TAG: Record<OutboxOperation["_tag"], OutboxReceipt["_tag"]> = {
  "chat.text": "ChatMessageReceipt",
  "chat.token": "ChatMessageReceipt",
  "chat.image": "ChatMessageReceipt",
  "chat.edit": "MessageEditReceipt",
  "chat.delete": "MessageDeletionReceipt",
  reaction: "ReactionReceipt",
  appMessage: "AppMessageReceipt",
};
const hasOpTag = S.is(
  S.Struct({
    _tag: S.Literals(
      OutboxOperation.pipe(S.toTaggedUnion("_tag")).discriminants,
    ),
  }),
);
// Upgrades persisted receipts missing `_tag` or using legacy `messageId`/`reactionId` keys.
const upgradeLegacyReceipt = (
  job: Record<string, unknown>,
): Record<string, unknown> => {
  const { operation, state } = job;
  if (!hasOpTag(operation) || !Predicate.isObject(state)) return job;
  const { result } = state;
  if (!Predicate.isObject(result)) return job;
  const { receipt } = result;
  if (!Predicate.isObject(receipt) || "_tag" in receipt) return job;
  const legacyKey = ["messageId", "reactionId"].find((k) => k in receipt);
  let upgraded = receipt;
  if (legacyKey !== undefined) {
    const { [legacyKey]: rumorId, ...rest } = receipt;
    upgraded = { ...rest, rumorId };
  }
  return {
    ...job,
    state: {
      ...state,
      result: {
        ...result,
        receipt: { _tag: RECEIPT_TAG[operation._tag], ...upgraded },
      },
    },
  };
};
export const PersistedOutboxJob = S.Record(S.String, S.Unknown).pipe(
  S.decode({
    decode: SchemaGetter.transform(upgradeLegacyReceipt),
    encode: SchemaGetter.passthrough(),
  }),
  S.decodeTo(StoredOutboxJob),
);
export interface OutboxStoreService {
  readonly insert: (job: StoredOutboxJob) => Effect.Effect<void>;
  readonly update: (job: StoredOutboxJob) => Effect.Effect<void>;
  readonly remove: (jobId: OutboxJobId) => Effect.Effect<void>;
  readonly loadAll: Effect.Effect<ReadonlyArray<StoredOutboxJob>>;
}
const decodeRawJobs = S.decodeUnknownOption(
  S.fromJsonString(S.Array(S.Unknown)),
);
const decodeJob = S.decodeUnknownOption(PersistedOutboxJob);
const encodeJobs = S.encodeSync(S.fromJsonString(S.Array(PersistedOutboxJob)));
const decodeJobs = (raw: string): ReadonlyArray<StoredOutboxJob> =>
  Option.getOrElse(decodeRawJobs(raw), () => []).flatMap((i) =>
    Option.toArray(decodeJob(i)),
  );
export class OutboxStore extends Context.Service<
  OutboxStore,
  OutboxStoreService
>()("linkstr/OutboxStore") {
  static readonly inMemory: Layer.Layer<OutboxStore> = Layer.sync(
    OutboxStore,
    () => {
      const jobs = new Map<string, StoredOutboxJob>();
      const put = (j: StoredOutboxJob) =>
        Effect.sync(() => void jobs.set(j.jobId, j));
      return {
        insert: put,
        update: put,
        remove: (id) => Effect.sync(() => void jobs.delete(id)),
        loadAll: Effect.sync(() => [...jobs.values()]),
      };
    },
  );
  static fromStringStorage(
    storage: I.StringStorage,
    key: string,
  ): Layer.Layer<OutboxStore> {
    return Layer.sync(OutboxStore, () => {
      const slot = I.stringStorageSlot<ReadonlyArray<StoredOutboxJob>>(
        storage,
        key,
        { decode: decodeJobs, encode: encodeJobs },
      );
      const load = () => slot.read() ?? [];
      return {
        insert: (j) => Effect.sync(() => slot.write([...load(), j])),
        update: (j) =>
          Effect.sync(() =>
            slot.write(load().map((x) => (x.jobId === j.jobId ? j : x))),
          ),
        remove: (id) =>
          Effect.sync(() => slot.write(load().filter((x) => x.jobId !== id))),
        loadAll: Effect.sync(load),
      };
    });
  }
}
const normalizeAndEncode = (
  op: OutboxOperation,
  a: D.Pubkey,
  sentAt: D.UnixSeconds,
  clientId: D.ClientId,
): { readonly normalized: OutboxOperation; readonly rumor: I.Rumor } => {
  const m = { clientId, sentAt };
  const mk = <T extends OutboxOperation["_tag"], Dr>(
    _tag: T,
    draft: Dr,
    enc: (d: Dr, a: D.Pubkey, s: D.UnixSeconds, c: D.ClientId) => I.Rumor,
  ) => ({
    normalized: { _tag, draft },
    rumor: enc(draft, a, sentAt, clientId),
  });
  if (op._tag === "chat.text") {
    const d = new TextMessageDraft({ ...op.draft, ...m });
    return mk(op._tag, d, encodeTextRumor);
  }
  if (op._tag === "chat.token") {
    const d = new TokenMessageDraft({ ...op.draft, ...m });
    return mk(op._tag, d, encodeTokenRumor);
  }
  if (op._tag === "chat.image") {
    const d = new ImageMessageDraft({ ...op.draft, ...m });
    return mk(op._tag, d, encodeImageRumor);
  }
  if (op._tag === "chat.edit") {
    const d = new EditMessageDraft({ ...op.draft, ...m });
    return mk(op._tag, d, encodeEditRumor);
  }
  if (op._tag === "chat.delete") {
    const d = new DeleteMessageDraft({ ...op.draft, ...m });
    return mk(op._tag, d, encodeDeletionRumor);
  }
  if (op._tag === "reaction") {
    const d = new ReactionDraft({ ...op.draft, ...m });
    return mk(op._tag, d, encodeReactionRumor);
  }
  const d = new AppMessageDraft({ ...op.draft, ...m });
  return mk(op._tag, d, encodeAppMessageRumor);
};
export const outboxRumorId = (
  op: OutboxOperation,
  author: D.Pubkey,
): D.RumorId | null => {
  const { clientId, sentAt } = op.draft;
  return clientId === undefined || sentAt === undefined
    ? null
    : D.RumorId.make(normalizeAndEncode(op, author, sentAt, clientId).rumor.id);
};
interface OnlineEventTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}
const isOnlineTarget = (v: unknown): v is OnlineEventTarget =>
  Predicate.isObject(v) &&
  typeof v.addEventListener === "function" &&
  typeof v.removeEventListener === "function";
const fifo = (jobs: ReadonlyArray<StoredOutboxJob>) =>
  [...jobs].sort((a, b) => a.enqueuedAt - b.enqueuedAt);
const makeOutbox = Effect.gen(function* () {
  const [store, chat, reactions, appMessages, identity, inspector] = [
    yield* OutboxStore,
    yield* Chat,
    yield* Reactions,
    yield* AppMessages,
    yield* LinkstrIdentity,
    yield* Diag.Inspector.orNoop,
  ];
  const terminals = yield* I.acquireStreamQueue(
    Queue.unbounded<OutboxResult, Cause.Done>(),
  );
  const wake = yield* Effect.acquireRelease(
    Queue.sliding<void>(1),
    Queue.shutdown,
  );
  const target: unknown = globalThis;
  if (isOnlineTarget(target)) {
    const flush = () => {
      Queue.offerUnsafe(wake, undefined);
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => target.addEventListener("online", flush)),
      () => Effect.sync(() => target.removeEventListener("online", flush)),
    );
  }
  const dispatch = (
    op: OutboxOperation,
  ): Effect.Effect<
    OutboxReceipt,
    D.RecipientNotReached | D.NoRelayReachable | D.WrapNotDelivered
  > => {
    switch (op._tag) {
      case "chat.text":
        return chat.sendText(op.draft);
      case "chat.token":
        return chat.sendToken(op.draft);
      case "chat.image":
        return chat.sendImage(op.draft);
      case "chat.edit":
        return chat.edit(op.draft);
      case "chat.delete":
        return chat.deleteMessage(op.draft);
      case "reaction":
        return reactions.react(op.draft);
      case "appMessage":
        return appMessages.send(op.draft);
    }
  };
  const settle = (job: StoredOutboxJob, result: OutboxResult) =>
    Effect.gen(function* () {
      yield* store.update(
        new StoredOutboxJob({
          ...job,
          state: { _tag: "awaiting-ack", result },
        }),
      );
      yield* Queue.offer(terminals, result);
      const params = { jobId: job.jobId, ref: job.ref };
      inspector.emit(() =>
        result._tag === "OutboxJobSucceeded"
          ? new Diag.PlainOperationSucceeded(
              {
                name: "outbox.job",
                params,
                eventIds: [D.EventId.make(result.receipt.rumorId)],
                result,
              },
              { disableChecks: true },
            )
          : new Diag.OperationFailed(
              { name: "outbox.job", params, error: result },
              { disableChecks: true },
            ),
      );
    });
  const fail = (
    job: StoredOutboxJob,
    reason: OutboxFailureReason,
    detail: string,
  ) =>
    settle(
      job,
      new OutboxJobFailed({ jobId: job.jobId, ref: job.ref, reason, detail }),
    );
  const runToTerminal = (job: StoredOutboxJob): Effect.Effect<void> =>
    Effect.gen(function* () {
      let backoff = Duration.seconds(1);
      for (;;) {
        const res = yield* Effect.exit(dispatch(job.operation));
        if (Exit.isSuccess(res))
          return yield* settle(
            job,
            new OutboxJobSucceeded({
              jobId: job.jobId,
              ref: job.ref,
              receipt: res.value,
            }),
          );
        if (Cause.hasInterruptsOnly(res.cause)) return yield* Effect.interrupt;
        if (Option.isNone(Cause.findErrorOption(res.cause)))
          return yield* fail(job, "unexpected-error", Cause.pretty(res.cause));
        yield* Effect.race(Effect.sleep(backoff), Queue.take(wake));
        backoff = Duration.min(
          Duration.times(backoff, 2),
          Duration.seconds(60),
        );
      }
    });
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      for (const job of fifo(yield* store.loadAll)) {
        if (job.state._tag === "awaiting-ack")
          yield* Queue.offer(terminals, job.state.result);
        else if (job.pubkey !== identity.pubkey)
          yield* fail(
            job,
            "identity-changed",
            `enqueued under ${job.pubkey}, current identity is ${identity.pubkey}`,
          );
      }
      while (true) {
        const job = fifo(yield* store.loadAll).find(
          (j) => j.state._tag === "queued",
        );
        if (job === undefined) yield* Queue.take(wake);
        else yield* runToTerminal(job);
      }
    }),
  );
  const enqueue = (op: OutboxOperation, ref: OutboxRef) =>
    Effect.gen(function* () {
      const clientId = op.draft.clientId ?? (yield* I.freshClientId);
      const sentAt = op.draft.sentAt ?? (yield* I.nowSeconds);
      const { normalized, rumor } = normalizeAndEncode(
        op,
        identity.pubkey,
        sentAt,
        clientId,
      );
      const job = new StoredOutboxJob({
        jobId: OutboxJobId.make(crypto.randomUUID()),
        ref,
        operation: normalized,
        pubkey: identity.pubkey,
        enqueuedAt: yield* I.nowSeconds,
        state: { _tag: "queued" },
      });
      yield* store.insert(job);
      yield* Queue.offer(wake, undefined);
      const receipt = new EnqueueReceipt({
        jobId: job.jobId,
        ref,
        rumorId: D.RumorId.make(rumor.id),
        clientId,
        sentAt,
      });
      inspector.emit(
        () =>
          new Diag.PlainOperationSucceeded(
            {
              name: "outbox.enqueue",
              params: I.redactInspectorSecrets({ ref, operation: normalized }),
              eventIds: [D.EventId.make(rumor.id)],
              result: receipt,
            },
            { disableChecks: true },
          ),
      );
      return receipt;
    });
  return {
    enqueue,
    results: Stream.fromQueue(terminals),
    ack: (jobId: OutboxJobId) => store.remove(jobId),
  } as const;
});
export class Outbox extends Context.Service<Outbox>()("linkstr/Outbox", {
  make: makeOutbox,
}) {
  static readonly layer = Layer.effect(this, this.make);
}
