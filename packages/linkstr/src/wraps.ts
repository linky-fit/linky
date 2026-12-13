import { getTokenMetadata } from "@cashu/cashu-ts";
import {
  Cause,
  Context,
  Deferred,
  Duration as Dur,
  Effect as E,
  Exit,
  Layer,
  Option as O,
  Predicate as P,
  Queue as Q,
  Result as R,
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
import { LinkstrIdentity, type LinkstrIdentityService } from "./services";

const [CHAT_TEXT_KIND, CHAT_IMAGE_KIND, CHAT_DELETION_KIND] = [14, 15, 5];
const [Opt, Null, Arr] = [S.optional, S.NullOr, S.Array];
const [Rid, Cid, Sec, Pk] = [D.RumorId, D.ClientId, D.UnixSeconds, D.Pubkey];
const Hex64 = S.String.check(S.isPattern(I.HEX_64));
const dc = { disableChecks: true } as const;
const linkyTag = (v: string, ...more: I.NostrTags): I.NostrTags => [
  ["linky", v],
  ...more,
];
type Id = LinkstrIdentityService;
type Res<A> = R.Result<A, DropReason>;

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
const decodeNut18 = I.jsonDecoder(
  S.Struct({
    mint: S.String,
    unit: S.String,
    proofs: S.NonEmptyArray(S.Unknown),
  }),
);
export const PaymentRequestPayloadText = I.NonEmptyTrimmed.check(
  S.makeFilter((v: string) => O.isSome(decodeNut18(v)), {
    expected: "a NUT-18 payment payload",
  }),
).pipe(S.brand("PaymentRequestPayloadText"));
export type PaymentRequestPayloadText = typeof PaymentRequestPayloadText.Type;
export class PrivateImage extends S.Class<PrivateImage>("PrivateImage")(
  S.Struct({
    url: I.NonEmptyTrimmed,
    fileType: I.NonEmptyTrimmed,
    encryptionAlgorithm: S.Literal("aes-gcm"),
    key: Hex64,
    nonce: S.String.check(S.isPattern(/^[0-9a-f]{24}$/)),
    encryptedSha256: Hex64,
    originalSha256: Hex64,
    encryptedSize: I.PositiveInt,
    width: Opt(I.PositiveInt),
    height: Opt(I.PositiveInt),
    fileName: Opt(I.NonEmptyTrimmed),
    storageEncoding: S.Literals(["base64", "raw"]),
  }).check(
    S.makeFilter(
      (i) =>
        (i.width === undefined) === (i.height === undefined) ||
        "width and height must be given together",
    ),
  ),
) {}
const draftMeta = { to: Pk, clientId: Opt(Cid), sentAt: Opt(Sec) };
const replyMeta = { replyTo: Opt(Rid), root: Opt(Rid) };
export class TextMessageDraft extends S.Class<TextMessageDraft>(
  "TextMessageDraft",
)({ ...draftMeta, ...replyMeta, content: MessageText }) {}
export class TokenMessageDraft extends S.Class<TokenMessageDraft>(
  "TokenMessageDraft",
)({
  ...draftMeta,
  ...replyMeta,
  token: S.Union([CashuTokenText, PaymentRequestPayloadText]),
  recipientRelays: Opt(Arr(D.RelayUrl)),
}) {}
export class ImageMessageDraft extends S.Class<ImageMessageDraft>(
  "ImageMessageDraft",
)({ ...draftMeta, ...replyMeta, image: PrivateImage }) {}
export class EditMessageDraft extends S.Class<EditMessageDraft>(
  "EditMessageDraft",
)({ ...draftMeta, editOf: Rid, content: MessageText }) {}
export class DeleteMessageDraft extends S.Class<DeleteMessageDraft>(
  "DeleteMessageDraft",
)({ ...draftMeta, deleteOf: Rid, deleteOfKind: DeletedMessageKind }) {}
export class ChatMessageReceipt extends S.TaggedClass<ChatMessageReceipt>()(
  "ChatMessageReceipt",
  I.peerReceiptFields,
) {}
export class MessageEditReceipt extends S.TaggedClass<MessageEditReceipt>()(
  "MessageEditReceipt",
  { ...I.peerReceiptFields, editOf: Rid },
) {}
export class MessageDeletionReceipt extends S.TaggedClass<MessageDeletionReceipt>()(
  "MessageDeletionReceipt",
  { ...I.peerReceiptFields, deleteOf: Rid },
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
const chatFields = {
  messageId: Rid,
  body: MessageBody,
  replyTo: Null(Rid),
  root: Null(Rid),
  editOf: Null(Rid),
  clientId: Null(Cid),
  sentAt: Sec,
};
export class ChatMessageReceived extends S.TaggedClass<ChatMessageReceived>()(
  "ChatMessageReceived",
  { ...chatFields, from: Pk },
) {}
export class OwnChatMessageConfirmed extends S.TaggedClass<OwnChatMessageConfirmed>()(
  "OwnChatMessageConfirmed",
  { ...chatFields, to: Pk },
) {}
const delFields = { deletionId: Rid, deleteOf: Rid, sentAt: Sec };
export class ChatMessageDeleted extends S.TaggedClass<ChatMessageDeleted>()(
  "ChatMessageDeleted",
  { ...delFields, from: Pk },
) {}
export class OwnChatMessageDeletionConfirmed extends S.TaggedClass<OwnChatMessageDeletionConfirmed>()(
  "OwnChatMessageDeletionConfirmed",
  { ...delFields, to: Pk, clientId: Null(Cid) },
) {}
export const ChatInboxEvent = S.Union([
  ChatMessageReceived,
  OwnChatMessageConfirmed,
  ChatMessageDeleted,
  OwnChatMessageDeletionConfirmed,
]);
export type ChatInboxEvent = typeof ChatInboxEvent.Type;
const kindTag = (k: DeletedMessageKind) => (k === "text" ? "14" : "15");
const [decodePrivateImage, isCashuTokenText] = [
  S.decodeUnknownResult(PrivateImage),
  S.is(CashuTokenText),
];
const replyTags = (d: {
  readonly replyTo?: D.RumorId | undefined;
  readonly root?: D.RumorId | undefined;
}): I.NostrTags =>
  d.replyTo === undefined
    ? []
    : [
        ["e", d.root ?? d.replyTo, "", "root"],
        ["e", d.replyTo, "", "reply"],
      ];
const encText: Del.EncodeRumor<TextMessageDraft> = (d, m) =>
  m.rumor(CHAT_TEXT_KIND, replyTags(d), d.content);
const encToken: Del.EncodeRumor<TokenMessageDraft> = (d, m) =>
  m.rumor(CHAT_TEXT_KIND, replyTags(d), d.token);
const encImage: Del.EncodeRumor<ImageMessageDraft> = (d, m) => {
  const { image: i } = d;
  const tags: I.NostrTags = [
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
    ...replyTags(d),
  ];
  return m.rumor(CHAT_IMAGE_KIND, tags, i.url);
};
const encEdit: Del.EncodeRumor<EditMessageDraft> = (d, m) =>
  m.tail(CHAT_TEXT_KIND, [["edited_from", d.editOf]], d.content);
const encDel: Del.EncodeRumor<DeleteMessageDraft> = (d, m) =>
  m.tail(
    CHAT_DELETION_KIND,
    [
      ["e", d.deleteOf],
      ["k", kindTag(d.deleteOfKind)],
    ],
    "",
  );
const isChatDeletion = (r: I.Rumor) =>
  r.kind === CHAT_DELETION_KIND &&
  I.tagValues(r.tags, "k").some((v) => v.trim() === "14" || v.trim() === "15");
const resolvePeer = (r: I.Rumor, me: D.Pubkey): D.Pubkey | null => {
  const ps = I.tagValues(r.tags, "p");
  return r.pubkey === me
    ? (ps.find((c): c is D.Pubkey => c !== me && D.isPubkey(c)) ?? null)
    : ps.includes(me)
      ? r.pubkey
      : null;
};
const extractReply = (tags: I.NostrTags) => {
  const es = I.tagsNamed(tags, "e");
  let [root, replyTo, first, last]: Array<D.RumorId | null> = [
    null,
    null,
    null,
    null,
  ];
  for (const tag of es) {
    const v = tag[1]?.trim();
    if (!v || !D.isRumorId(v)) continue;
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
  id: Id,
  pks: ReadonlyArray<D.Pubkey>,
) => {
  const pl = content.trim();
  if (pl.length < 132 || !/^[A-Za-z0-9+/]+={0,2}$/.test(pl)) return false;
  for (const pk of new Set(pks)) {
    try {
      decrypt(pl, nip44ConversationKey(id.secretKey, pk));
      return true;
    } catch {
      continue;
    }
  }
  return false;
};
const decodeImageBody = (r: I.Rumor): Res<MessageBody> => {
  const tag = (n: string) => I.firstTrimmedTagValue(r.tags, n);
  const low = (n: string) => tag(n)?.toLowerCase();
  const [dim, enc, fileName] = [tag("dim"), tag("encoding"), tag("name")];
  const dm = /^(\d+)x(\d+)$/i.exec(dim ?? "");
  const size = Number.parseInt(tag("size") ?? "", 10);
  if ((dim !== null && !dm) || (enc !== null && enc !== "base64"))
    return R.fail("invalid-image");
  const dec = decodePrivateImage({
    url: r.content.trim(),
    fileType: tag("file-type"),
    encryptionAlgorithm: tag("encryption-algorithm"),
    key: low("decryption-key"),
    nonce: low("decryption-nonce"),
    encryptedSha256: low("x"),
    originalSha256: low("ox"),
    encryptedSize: Number.isFinite(size) ? Math.trunc(size) : size,
    ...(dm ? { width: Number(dm[1]), height: Number(dm[2]) } : {}),
    ...(fileName ? { fileName } : {}),
    storageEncoding: enc === "base64" ? "base64" : "raw",
  });
  return R.isFailure(dec)
    ? R.fail("invalid-image")
    : R.succeed(new ImageBody({ image: dec.success }));
};
const decodeTextBody = (
  r: I.Rumor,
  id: Id,
  pks: ReadonlyArray<D.Pubkey>,
): Res<MessageBody> => {
  if (!r.content.trim()) return R.fail("empty-message");
  if (isNestedPayload(r.content, id, pks)) return R.fail("nested-payload");
  const c = extractWholeCashuToken(r.content);
  return R.succeed(
    c && isCashuTokenText(c)
      ? new TokenBody({ token: c })
      : new TextBody({ text: r.content }),
  );
};
const decodeChatRumor = (
  r: I.Rumor,
  rid: D.RumorId,
  id: Id,
  wrapPk: D.Pubkey,
): Res<ChatInboxEvent> => {
  const peer = resolvePeer(r, id.pubkey);
  if (!peer) return R.fail("invalid-message");
  const editTag = I.tagsNamed(r.tags, "edited_from")[0];
  let editOf: D.RumorId | null = null;
  if (editTag !== undefined) {
    const v = editTag[1]?.trim();
    if (!v || !D.isRumorId(v)) return R.fail("invalid-edit");
    editOf = v;
  }
  const body =
    r.kind === CHAT_IMAGE_KIND
      ? decodeImageBody(r)
      : decodeTextBody(r, id, [r.pubkey, peer, wrapPk]);
  if (R.isFailure(body)) return R.fail(body.failure);
  const { replyTo, root } =
    editOf === null ? extractReply(r.tags) : { replyTo: null, root: null };
  const f = {
    messageId: rid,
    body: body.success,
    replyTo,
    root,
    editOf,
    clientId: I.clientIdFromTags(r.tags),
    sentAt: r.created_at,
  };
  return R.succeed(
    r.pubkey === id.pubkey
      ? new OwnChatMessageConfirmed({ ...f, to: peer })
      : new ChatMessageReceived({ ...f, from: peer }),
  );
};
const decodeChatDeletion = (
  r: I.Rumor,
  rid: D.RumorId,
  me: D.Pubkey,
): Res<ChatInboxEvent> => {
  const [peer, deleteOf] = [
    resolvePeer(r, me),
    I.firstTrimmedTagValue(r.tags, "e"),
  ];
  if (!peer) return R.fail("invalid-message");
  if (!deleteOf || !D.isRumorId(deleteOf)) return R.fail("invalid-deletion");
  const b = { deletionId: rid, deleteOf, sentAt: r.created_at };
  return R.succeed(
    r.pubkey === me
      ? new OwnChatMessageDeletionConfirmed({
          ...b,
          to: peer,
          clientId: I.clientIdFromTags(r.tags),
        })
      : new ChatMessageDeleted({ ...b, from: peer }),
  );
};
const chatRcpt = (o: Del.PeerSendOutcome) => new ChatMessageReceipt(o);
export class Chat extends Context.Service<Chat>()("linkstr/Chat", {
  make: E.map(Del.makeDeliveryContext, (ctx) => ({
    sendText: Del.sendToPeer(ctx, "chat.sendText", encText, chatRcpt, {
      push: true,
    }),
    sendImage: Del.sendToPeer(ctx, "chat.sendImage", encImage, chatRcpt, {
      push: true,
    }),
    sendToken: Del.sendToPeer(ctx, "chat.sendToken", encToken, chatRcpt, {
      order: "recipientFirst",
    }),
    edit: Del.sendToPeer(
      ctx,
      "chat.edit",
      encEdit,
      (o, _, d) => new MessageEditReceipt({ ...o, editOf: d.editOf }),
    ),
    deleteMessage: Del.sendToPeer(
      ctx,
      "chat.deleteMessage",
      encDel,
      (o, _, d) => new MessageDeletionReceipt({ ...o, deleteOf: d.deleteOf }),
    ),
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
    messageId: Rid,
    from: Pk,
    app: AppNamespace,
    content: S.String,
    clientId: Null(Cid),
    sentAt: Sec,
  },
) {}
export const AppMessageInboxEvent = S.Union([AppMessageReceived]);
export type AppMessageInboxEvent = typeof AppMessageInboxEvent.Type;
const isAppNamespace = S.is(AppNamespace);
const isIncomingLinky = (r: I.Rumor, me: D.Pubkey, val: string) =>
  I.hasTag(r.tags, "linky", val) &&
  r.pubkey !== me &&
  I.tagValues(r.tags, "p").includes(me);
const encAppMsg: Del.EncodeRumor<AppMessageDraft> = (d, m) =>
  m.rumor(
    APP_MESSAGE_KIND,
    linkyTag(APP_MESSAGE_VALUE, ["app", d.app]),
    d.content,
  );
const decodeAppMsg = (
  r: I.Rumor,
  rid: D.RumorId,
  me: D.Pubkey,
): Res<AppMessageInboxEvent> => {
  const app = I.firstTagValue(r.tags, "app");
  if (
    !isIncomingLinky(r, me, APP_MESSAGE_VALUE) ||
    !app ||
    !isAppNamespace(app)
  )
    return R.fail("invalid-app-message");
  return R.succeed(
    new AppMessageReceived({
      messageId: rid,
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
    make: E.map(Del.makeDeliveryContext, (ctx) => ({
      send: Del.sendToRecipient(
        ctx,
        "appMessages.send",
        encAppMsg,
        (o) => new AppMessageReceipt(o),
        {
          params: (d) => ({ to: d.to, app: d.app, clientId: d.clientId }),
        },
      ),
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
  readonly decode: (event: AppMessageReceived) => O.Option<A>;
}
export const appMessageChannel = <A, T>(
  app: AppNamespace,
  schema: S.Codec<A, T>,
): AppMessageChannel<A> => {
  const json = S.fromJsonString(schema);
  const [encode, decode] = [S.encodeSync(json), S.decodeUnknownOption(json)];
  return {
    app,
    draft: (to, msg, o) =>
      new AppMessageDraft({
        to,
        app,
        content: encode(msg),
        ...(o?.clientId ? { clientId: o.clientId } : {}),
      }),
    decode: (e) => (e.app === app ? decode(e.content) : O.none()),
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
  offerer: Pk,
  status: BankOfferStatus,
  amountText: I.NonEmptyTrimmed,
  text: I.NonEmptyTrimmed,
  amountSat: Opt(I.PositiveInt),
  initiatedAtSec: Opt(Sec),
  bankPaidAtSec: Opt(Sec),
  expiresAtSec: Opt(Sec),
  extensionSec: Opt(I.PositiveInt),
  spdPayload: Opt(I.NonEmptyTrimmed),
  currency: Opt(S.String.check(S.isPattern(/^[A-Z]{3}$/))),
  pushMark: Opt(S.Boolean),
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
const snapFields = {
  snapshotId: Rid,
  offerId: BankOfferId,
  offerer: Pk,
  status: BankOfferStatus,
  amountText: S.String,
  text: Null(S.String),
  amountSat: Null(S.Int),
  initiatedAtSec: Null(Sec),
  bankPaidAtSec: Null(Sec),
  expiresAtSec: Null(Sec),
  extensionSec: Null(S.Int),
  spdPayload: Null(S.String),
  currency: Null(S.String),
  statusUpdatedAtSec: Null(Sec),
  clientId: Null(Cid),
  sentAt: Sec,
};
export class BankOfferSnapshotReceived extends S.TaggedClass<BankOfferSnapshotReceived>()(
  "BankOfferSnapshotReceived",
  { from: Pk, ...snapFields },
) {}
export class OwnBankOfferSnapshotConfirmed extends S.TaggedClass<OwnBankOfferSnapshotConfirmed>()(
  "OwnBankOfferSnapshotConfirmed",
  { to: Pk, ...snapFields },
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
const encBankOffer: Del.EncodeRumor<BankOfferDraft> = (d, m) =>
  m.rumor(
    BANK_OFFER_KIND,
    [
      ["offer", d.offerId],
      ["offerer", d.offerer],
      ["linky", BANK_OFFER_VALUE],
      ["status", d.status],
    ],
    encodeBankOfferContent({
      ...d,
      statusUpdatedAtSec: m.sentAt,
      initiatedAtSec:
        d.initiatedAtSec ?? (d.status === "offered" ? m.sentAt : null),
      bankPaidAtSec:
        d.bankPaidAtSec ?? (d.status === "bank_paid" ? m.sentAt : null),
      expiresAtSec: d.expiresAtSec ?? null,
      extensionSec: d.extensionSec ?? null,
      amountSat: d.amountSat ?? null,
      spdPayload: d.spdPayload ?? null,
      currency: d.currency ?? null,
    }),
  );
const [isBankOfferId, isBankOfferStatus, isPosInt] = [
  S.is(BankOfferId),
  S.is(BankOfferStatus),
  S.is(I.PositiveInt),
];
const decodeJsonRecord = I.jsonDecoder(S.Record(S.String, S.Unknown));
const trimmed = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const posInt = (v: unknown) => {
  const n =
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0;
  return isPosInt(n) ? n : null;
};
const unixSec = (v: unknown): D.UnixSeconds | null => {
  const n = posInt(v);
  return n !== null && D.isUnixSeconds(n) ? n : null;
};
const decodeBankOffer = (
  rumor: I.Rumor,
  rid: D.RumorId,
  me: D.Pubkey,
): Res<BankOfferInboxEvent> => {
  const fail = () => R.fail<DropReason>("invalid-bank-offer");
  const ps = I.tagValues(rumor.tags, "p");
  if (!I.hasTag(rumor.tags, "linky", BANK_OFFER_VALUE) || !ps.includes(me))
    return fail();
  const r = O.getOrNull(decodeJsonRecord(rumor.content));
  if (!r || r.type !== "linky.bank_payment_offer") return fail();
  const [offerId, amountText] = [trimmed(r.offerId), trimmed(r.amountText)];
  const offerer =
    trimmed(r.offererPublicKey) ??
    I.firstTrimmedTagValue(rumor.tags, "offerer");
  if (
    !offerId ||
    !isBankOfferId(offerId) ||
    !amountText ||
    !isBankOfferStatus(r.status) ||
    !offerer ||
    !D.isPubkey(offerer) ||
    !ps.includes(offerer) ||
    (OFFERER_STATUSES.has(r.status)
      ? rumor.pubkey !== offerer
      : rumor.pubkey === offerer) ||
    (rumor.pubkey !== me && rumor.pubkey !== offerer && offerer !== me)
  )
    return fail();
  const snap = {
    snapshotId: rid,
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
    return R.succeed(
      new BankOfferSnapshotReceived({ from: rumor.pubkey, ...snap }),
    );
  const to = ps.find((v): v is D.Pubkey => v !== rumor.pubkey && D.isPubkey(v));
  return to
    ? R.succeed(new OwnBankOfferSnapshotConfirmed({ to, ...snap }))
    : fail();
};
export class BankOffers extends Context.Service<BankOffers>()(
  "linkstr/BankOffers",
  {
    make: E.map(Del.makeDeliveryContext, (ctx) => ({
      send: Del.sendToPeer(
        ctx,
        "bankOffers.send",
        encBankOffer,
        (o, r, d) =>
          new BankOfferReceipt({
            ...o,
            offerId: d.offerId,
            status: d.status,
            content: r.content,
          }),
        {
          push: (d) => d.pushMark ?? shouldPushBankOfferStatus(d.status),
          order: (d) =>
            d.status === "bank_details_sent" ? "selfFirst" : "recipientFirst",
        },
      ),
    })),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Payment notices (NIP-17 kind 24133) ---
const [PAYMENT_NOTICE_KIND, PAYMENT_NOTICE_VALUE] = [24133, "payment_notice"];
export const PaymentNoticeContext = S.Literal("bank_payment_offer");
export type PaymentNoticeContext = typeof PaymentNoticeContext.Type;
export class PaymentNoticeDraft extends S.Class<PaymentNoticeDraft>(
  "PaymentNoticeDraft",
)({
  to: Pk,
  context: Opt(PaymentNoticeContext),
  offerId: Opt(I.NonEmptyTrimmed),
  clientId: Opt(Cid),
}) {}
export class PaymentNoticeReceipt extends S.TaggedClass<PaymentNoticeReceipt>()(
  "PaymentNoticeReceipt",
  I.singleReceiptFields,
) {}
export class PaymentNoticeReceived extends S.TaggedClass<PaymentNoticeReceived>()(
  "PaymentNoticeReceived",
  {
    noticeId: Rid,
    from: Pk,
    context: Null(PaymentNoticeContext),
    offerId: Null(I.NonEmptyTrimmed),
    sentAt: Sec,
  },
) {}
export const PaymentNoticeInboxEvent = S.Union([PaymentNoticeReceived]);
export type PaymentNoticeInboxEvent = typeof PaymentNoticeInboxEvent.Type;
const encPayNotice: Del.EncodeRumor<PaymentNoticeDraft> = (d, m) =>
  m.rumor(
    PAYMENT_NOTICE_KIND,
    linkyTag(
      PAYMENT_NOTICE_VALUE,
      ...(d.context ? [["context", d.context]] : []),
      ...(d.offerId ? [["offer", d.offerId]] : []),
    ),
    PAYMENT_NOTICE_VALUE,
  );
const decodePayNotice = (
  r: I.Rumor,
  rid: D.RumorId,
  me: D.Pubkey,
): Res<PaymentNoticeInboxEvent> =>
  !isIncomingLinky(r, me, PAYMENT_NOTICE_VALUE)
    ? R.fail("invalid-notice")
    : R.succeed(
        new PaymentNoticeReceived({
          noticeId: rid,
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
    make: E.map(Del.makeDeliveryContext, (ctx) => ({
      send: Del.sendToRecipient(
        ctx,
        "paymentNotices.send",
        encPayNotice,
        (o) => new PaymentNoticeReceipt(o),
        { push: true },
      ),
    })),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Reactions & retractions (NIP-17 kinds 7 & 5) ---
const [REACTION_KIND, RETRACTION_KIND] = [7, 5];
export const Emoji = I.NonEmptyTrimmed.check(S.isMaxLength(32)).pipe(
  S.brand("Emoji"),
);
export type Emoji = typeof Emoji.Type;
export const TargetKind = DeletedMessageKind;
export type TargetKind = typeof TargetKind.Type;
export class ReactionDraft extends S.Class<ReactionDraft>("ReactionDraft")({
  ...draftMeta,
  target: Rid,
  targetKind: TargetKind,
  targetAuthor: Pk,
  emoji: Emoji,
}) {}
export class RetractionDraft extends S.Class<RetractionDraft>(
  "RetractionDraft",
)({ to: Pk, reactionIds: S.NonEmptyArray(Rid), clientId: Opt(Cid) }) {}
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
  { reactionId: Rid, target: Rid, from: Pk, emoji: Emoji, sentAt: Sec },
) {}
export class OwnReactionConfirmed extends S.TaggedClass<OwnReactionConfirmed>()(
  "OwnReactionConfirmed",
  {
    reactionId: Rid,
    target: Rid,
    emoji: Emoji,
    clientId: Null(Cid),
    sentAt: Sec,
  },
) {}
export class ReactionRetracted extends S.TaggedClass<ReactionRetracted>()(
  "ReactionRetracted",
  { reactionIds: S.NonEmptyArray(Rid), from: Pk, sentAt: Sec },
) {}
export class OwnRetractionConfirmed extends S.TaggedClass<OwnRetractionConfirmed>()(
  "OwnRetractionConfirmed",
  {
    retractionId: Rid,
    reactionIds: S.NonEmptyArray(Rid),
    clientId: Null(Cid),
    sentAt: Sec,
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
const encReaction: Del.EncodeRumor<ReactionDraft> = (d, m) =>
  m.tail(
    REACTION_KIND,
    [
      ["e", d.target],
      ["k", kindTag(d.targetKind)],
    ],
    d.emoji,
    [["p", d.targetAuthor]],
  );
const encRetraction: Del.EncodeRumor<RetractionDraft> = (d, m) =>
  m.tail(
    RETRACTION_KIND,
    d.reactionIds.map((id) => ["e", id]),
    "",
  );
const decodeReaction = (
  r: I.Rumor,
  rid: D.RumorId,
  me: D.Pubkey,
): Res<ReactionInboxEvent> => {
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
      !isEmoji(emoji)
    )
      return R.fail("invalid-reaction");
    const b = { reactionId: rid, target, emoji, sentAt: r.created_at };
    return R.succeed(
      r.pubkey === me
        ? new OwnReactionConfirmed({
            ...b,
            clientId: I.clientIdFromTags(r.tags),
          })
        : new ReactionAdded({ ...b, from: r.pubkey }),
    );
  }
  const [head, ...tail] = I.tagValues(r.tags, "e").filter(D.isRumorId);
  if (head === undefined) return R.fail("invalid-retraction");
  const reactionIds: [typeof head, ...typeof tail] = [head, ...tail];
  return R.succeed(
    r.pubkey === me
      ? new OwnRetractionConfirmed({
          retractionId: rid,
          reactionIds,
          clientId: I.clientIdFromTags(r.tags),
          sentAt: r.created_at,
        })
      : new ReactionRetracted({
          reactionIds,
          from: r.pubkey,
          sentAt: r.created_at,
        }),
  );
};
export class Reactions extends Context.Service<Reactions>()(
  "linkstr/Reactions",
  {
    make: E.map(Del.makeDeliveryContext, (ctx) => ({
      react: Del.sendToPeer(
        ctx,
        "reactions.react",
        encReaction,
        (o) => new ReactionReceipt(o),
      ),
      retract: Del.sendToPeer(
        ctx,
        "reactions.retract",
        encRetraction,
        (o) => new RetractionReceipt(o),
      ),
    })),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}

// --- Seen receipts (NIP-17 kind 24136) ---
const [SEEN_RECEIPT_KIND, SEEN_RECEIPT_VALUE] = [24136, "seen_receipt"];
export class SeenReceiptDraft extends S.Class<SeenReceiptDraft>(
  "SeenReceiptDraft",
)({
  ...draftMeta,
  sinceSec: Sec,
  seenUpToSec: Sec,
  recipientFirst: Opt(S.Boolean),
}) {}
export class SeenReceiptSendReceipt extends S.TaggedClass<SeenReceiptSendReceipt>()(
  "SeenReceiptSendReceipt",
  I.peerReceiptFields,
) {}
const seenFields = {
  receiptId: Rid,
  sinceSec: Sec,
  seenUpToSec: Sec,
  sentAt: Sec,
};
export class SeenReceiptReceived extends S.TaggedClass<SeenReceiptReceived>()(
  "SeenReceiptReceived",
  { ...seenFields, from: Pk },
) {}
export class OwnSeenReceiptConfirmed extends S.TaggedClass<OwnSeenReceiptConfirmed>()(
  "OwnSeenReceiptConfirmed",
  { ...seenFields, to: Pk, clientId: Null(Cid) },
) {}
export const SeenReceiptInboxEvent = S.Union([
  SeenReceiptReceived,
  OwnSeenReceiptConfirmed,
]);
export type SeenReceiptInboxEvent = typeof SeenReceiptInboxEvent.Type;
const encSeenReceipt: Del.EncodeRumor<SeenReceiptDraft> = (d, m) =>
  m.rumor(
    SEEN_RECEIPT_KIND,
    linkyTag(SEEN_RECEIPT_VALUE, ["since", String(d.sinceSec)]),
    String(d.seenUpToSec),
  );
const decodeSec = (v: string | null) => {
  const n = v && /^[1-9][0-9]{0,10}$/.test(v) ? Number(v) : 0;
  return D.isUnixSeconds(n) ? n : null;
};
const decodeSeenReceipt = (
  r: I.Rumor,
  rid: D.RumorId,
  me: D.Pubkey,
): Res<SeenReceiptInboxEvent> => {
  const [seenUpToSec, sinceSec] = [
    decodeSec(r.content.trim()),
    decodeSec(I.firstTagValue(r.tags, "since")),
  ];
  if (
    !I.hasTag(r.tags, "linky", SEEN_RECEIPT_VALUE) ||
    !seenUpToSec ||
    !sinceSec ||
    sinceSec >= seenUpToSec
  )
    return R.fail("invalid-seen-receipt");
  const peer = resolvePeer(r, me);
  if (!peer)
    return R.fail(
      r.pubkey === me ? "invalid-seen-receipt" : "not-addressed-to-me",
    );
  const b = { receiptId: rid, sinceSec, seenUpToSec, sentAt: r.created_at };
  return R.succeed(
    r.pubkey === me
      ? new OwnSeenReceiptConfirmed({
          ...b,
          to: peer,
          clientId: I.clientIdFromTags(r.tags),
        })
      : new SeenReceiptReceived({ ...b, from: peer }),
  );
};
export class SeenReceipts extends Context.Service<SeenReceipts>()(
  "linkstr/SeenReceipts",
  {
    make: E.map(Del.makeDeliveryContext, (ctx) => {
      const send = Del.sendToPeer(
        ctx,
        "seenReceipts.send",
        encSeenReceipt,
        (o) => new SeenReceiptSendReceipt(o),
        {
          order: (d) => (d.recipientFirst ? "recipientFirst" : "parallel"),
        },
      );
      return {
        send,
        sendLatest: (draftNow: () => SeenReceiptDraft | null) =>
          E.flatMap(
            E.suspend(() =>
              ctx.transport.connect
                ? ctx.transport.connect(ctx.relayPolicy.writeRelays)
                : E.succeed(true),
            ),
            (ok) => {
              const d = ok ? draftNow() : null;
              return d ? send(d) : E.succeed(null);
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
  readonly has: (wrapId: D.WrapId) => E.Effect<boolean>;
  readonly record: (
    wrapId: D.WrapId,
    createdAt: D.UnixSeconds,
  ) => E.Effect<void>;
  readonly forgetBefore: (since: D.UnixSeconds) => E.Effect<void>;
}
const noneHandled: HandledWrapStoreService = {
  has: () => E.succeed(false),
  record: () => E.void,
  forgetBefore: () => E.void,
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
        has: (id) => E.sync(() => m.has(id)),
        record: (id, at) => E.sync(() => void m.set(id, at)),
        forgetBefore: (s) =>
          E.sync(() => m.forEach((at, id) => void (at < s && m.delete(id)))),
      };
    },
  );
  static readonly orNone: E.Effect<HandledWrapStoreService> = E.map(
    E.serviceOption(HandledWrapStore),
    O.getOrElse(() => noneHandled),
  );
}
export interface InboxCursorStoreService {
  readonly load: E.Effect<D.UnixSeconds | null>;
  readonly save: (cursor: D.UnixSeconds) => E.Effect<void>;
}
export class InboxCursorStore extends Context.Service<
  InboxCursorStore,
  InboxCursorStoreService
>()("linkstr/InboxCursorStore") {
  static readonly inMemory: Layer.Layer<InboxCursorStore> = Layer.sync(
    InboxCursorStore,
    () => {
      let c: D.UnixSeconds | null = null;
      return { load: E.sync(() => c), save: (n) => E.sync(() => void (c = n)) };
    },
  );
  static fromStringStorage(
    storage: I.StringStorage,
    key: string,
  ): Layer.Layer<InboxCursorStore> {
    return Layer.sync(InboxCursorStore, () => {
      const slot = I.stringStorageSlot<D.UnixSeconds>(storage, key, {
        decode: (r) =>
          Number.isInteger(Number(r)) && Number(r) > 0
            ? D.UnixSeconds.make(Number(r))
            : null,
        encode: String,
      });
      return {
        load: E.sync(slot.read),
        save: (c) => E.sync(() => slot.write(c)),
      };
    });
  }
}
export type WrapInboxEvent =
  | AppMessageInboxEvent
  | BankOfferInboxEvent
  | ReactionInboxEvent
  | ChatInboxEvent
  | PaymentNoticeInboxEvent
  | SeenReceiptInboxEvent
  | WrapDropped;
type DecodedWrap =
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
const decodeWrapResult = S.decodeUnknownResult(I.SignedWrapEvent);
const KIND_DECODER: Record<
  number,
  (r: I.Rumor, rid: D.RumorId, me: D.Pubkey) => Res<WrapInboxEvent>
> = {
  [PAYMENT_NOTICE_KIND]: decodePayNotice,
  [SEEN_RECEIPT_KIND]: decodeSeenReceipt,
  [APP_MESSAGE_KIND]: decodeAppMsg,
  [BANK_OFFER_KIND]: decodeBankOffer,
};
const routeRumor = (
  wrap: I.SignedWrapEvent,
  r: I.Rumor,
  id: Id,
): WrapInboxEvent => {
  const drop = (reason: DropReason) =>
    new WrapDropped({ wrapId: wrap.id, reason });
  if (!D.isRumorId(r.id)) return drop("malformed-rumor");
  const dec = KIND_DECODER[r.kind];
  const res: Res<WrapInboxEvent> =
    r.kind === CHAT_TEXT_KIND || r.kind === CHAT_IMAGE_KIND
      ? decodeChatRumor(r, r.id, id, wrap.pubkey)
      : r.kind === REACTION_KIND || r.kind === RETRACTION_KIND
        ? (isChatDeletion(r) ? decodeChatDeletion : decodeReaction)(
            r,
            r.id,
            id.pubkey,
          )
        : dec
          ? dec(r, r.id, id.pubkey)
          : R.fail("unsupported-kind");
  return R.isFailure(res) ? drop(res.failure) : res.success;
};
const decodeWrapEvent = (
  raw: unknown,
  id: Id,
  sealKey?: Del.SealKey,
): DecodedWrap => {
  const fail = (wrapId: D.WrapId | null, reason: DropReason): DecodedWrap => ({
    event: new WrapDropped({ wrapId, reason }),
    rumorKind: null,
    wrap: null,
  });
  const d = decodeWrapResult(raw);
  if (R.isFailure(d)) return fail(null, "malformed-wrap");
  const wrap = d.success;
  if (!I.tagValues(wrap.tags, "p").includes(id.pubkey))
    return fail(wrap.id, "not-addressed-to-me");
  const u = Del.unwrapToRumor(wrap, id.secretKey, sealKey);
  return R.isFailure(u)
    ? fail(wrap.id, u.failure)
    : {
        event: routeRumor(wrap, u.success, id),
        rumorKind: u.success.kind,
        wrap,
      };
};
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
  readonly ack: E.Effect<void>;
  readonly ackForNow: E.Effect<void>;
}
export interface WrapInboxOptions {
  readonly since?: D.UnixSeconds;
  readonly resubscribeDelay?: Dur.Duration;
}
export interface WrapFetchOptions {
  readonly extraRelays?: ReadonlyArray<D.RelayUrl>;
  readonly timeout?: Dur.Input;
}
export interface WrapInboxFeed {
  readonly events: Stream.Stream<DeliveredInboxEvent>;
  readonly caughtUp: E.Effect<void>;
}
export const NIP59_BACKDATE_MARGIN_SECONDS = 2 * 24 * 60 * 60;
export const MAX_BACKFILL_AGE_SECONDS = 30 * 24 * 60 * 60;
const [BACKFILL_PAGE_LIMIT, MAX_FAILED_WALK_ATTEMPTS] = [200, 3];
const isWrapId = S.is(D.WrapId);
const wrapIdOf = (raw: unknown): D.WrapId | null =>
  P.isObject(raw) && isWrapId(raw.id) ? raw.id : null;
const createdAtOf = (raw: unknown): number | null =>
  P.isObject(raw) &&
  typeof raw.created_at === "number" &&
  Number.isInteger(raw.created_at)
    ? raw.created_at
    : null;
const FINAL_DROPS: ReadonlySet<DropReason> = new Set([
  "unwrap-failed",
  "invalid-seal",
  "malformed-rumor",
  "sender-forged",
  "forged-rumor-id",
]);
type RawWrap = { readonly delivery: InboxDelivery; readonly raw: unknown };
type Handled = { readonly wrapId: D.WrapId; readonly createdAt: number };
const makeWrapInbox = E.gen(function* () {
  const {
    identity,
    transport,
    relayPolicy,
    inspector: ins,
  } = yield* Del.makeDeliveryContext;
  const [cursorStore, handledWraps] = [
    yield* InboxCursorStore,
    yield* HandledWrapStore.orNone,
  ];
  const sealKey = Del.makeSealKeys(identity.secretKey);
  const emit = (fn: () => Diag.InspectorEvent) => ins.emit(fn);
  const wrapFilter = (w: Filter): Filter => ({
    kinds: [1059],
    "#p": [identity.pubkey],
    ...w,
  });
  const fetchWrapEvent = (
    wrapId: D.WrapId,
    o?: WrapFetchOptions,
  ): E.Effect<
    WrapInboxEvent | null,
    D.AllRelaysUnreachable | D.NoReadRelaysConfigured
  > => {
    const fetched = E.gen(function* () {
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
    const op =
      o?.timeout === undefined
        ? fetched
        : E.timeoutOrElse(fetched, {
            duration: o.timeout,
            orElse: () => E.succeed({ result: null, eventIds: [] }),
          });
    return Del.inspectPlainOperation(ins, "inbox.fetchWrapEvent", {
      wrapId,
      ...o,
    })(op);
  };
  const open = (
    o?: WrapInboxOptions,
  ): E.Effect<WrapInboxFeed, D.NoReadRelaysConfigured, Scope.Scope> =>
    E.gen(function* () {
      const relays = relayPolicy.readRelays;
      if (relays.length === 0) return yield* new D.NoReadRelaysConfigured();
      const resubDelay = o?.resubscribeDelay ?? Dur.seconds(5);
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
      yield* E.addFinalizer(() => E.sync(() => void (closed = true)));
      const rawWraps = yield* I.acquireStreamQueue(
        Q.unbounded<RawWrap, Cause.Done>(),
      );
      const seenWrapIds = I.makeSeenWrapIds(I.DEFAULT_SEEN_WRAP_IDS_CAPACITY);
      const arrive = (delivery: InboxDelivery, raw: unknown) =>
        void (Q.offerUnsafe(rawWraps, { delivery, raw }) && outstanding++);
      const advance = E.suspend(() => {
        if (closed || outstanding > 0 || walking.size > 0) return E.void;
        Deferred.doneUnsafe(caughtUp, Exit.void);
        const confirmed = Math.min(newestConfirmed, ...unresolved.values());
        if (confirmed <= (cursor ?? 0)) return E.void;
        cursor = D.UnixSeconds.make(confirmed);
        return cursorStore.save(cursor);
      });
      const settle = (at: number | null) =>
        E.gen(function* () {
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
        handled: Handled | null,
      ) => {
        let done = false;
        const confirm = (forGood: boolean) =>
          E.suspend(() => {
            if (done) return E.void;
            done = true;
            const rec =
              forGood && handled
                ? E.flatMap(I.nowSeconds, (now) => {
                    const at = Math.min(handled.createdAt, now);
                    return D.isUnixSeconds(at)
                      ? handledWraps.record(handled.wrapId, at)
                      : E.void;
                  })
                : E.void;
            return E.andThen(rec, settle(wrapAt));
          });
        return { ack: confirm(true), ackForNow: confirm(false) };
      };
      const walkBack = (relay: D.RelayUrl) =>
        E.gen(function* () {
          walking.add(relay);
          const delivered = new Set<string>();
          let until: number | null = null;
          let [limit, largestPage, bound] = [BACKFILL_PAGE_LIMIT, 0, Infinity];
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
            for (const raw of page)
              if (!delivered.has(raw.id)) {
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
      for (const relay of relays) {
        let failedAttempts = 0;
        const subAndWalk = E.gen(function* () {
          const sub = yield* Deferred.make<void>();
          let eose = false;
          const onEose = () => (
            (eose = true),
            Deferred.doneUnsafe(sub, Exit.void)
          );
          const live = transport.subscribe(
            relay,
            [wrapFilter({ since, limit: 1 })],
            (e) => arrive(eose ? "live" : "backfill", e),
            { onEose },
          );
          yield* E.raceFirst(
            live,
            Deferred.await(sub).pipe(
              E.andThen(walkBack(relay)),
              E.andThen(E.never),
            ),
          );
        });
        const after = E.suspend(() => {
          if (!walking.has(relay)) return ((failedAttempts = 0), E.void);
          if (++failedAttempts < MAX_FAILED_WALK_ATTEMPTS) return E.void;
          walking.delete(relay);
          emit(() => new Diag.InboxWalkGivenUp({ relay, failedAttempts }, dc));
          return advance;
        });
        yield* E.forkScoped(
          I.resubscribeForever(
            E.andThen(E.exit(subAndWalk), after),
            resubDelay,
          ),
        );
      }
      return {
        events: I.compactMapEffect(
          Stream.fromQueue(rawWraps),
          ({ delivery, raw }) =>
            E.gen(function* () {
              const id = wrapIdOf(raw);
              if (
                id &&
                (seenWrapIds.has(id) || (yield* handledWraps.has(id)))
              ) {
                emit(() => new Diag.InboxWrapDeduped({ wrapId: id }, dc));
                yield* settle(null);
                return O.none<DeliveredInboxEvent>();
              }
              const dec = decodeWrapEvent(raw, identity, sealKey);
              const wrapId = dec.wrap ? dec.wrap.id : dec.event.wrapId;
              const wrapAt = dec.wrap ? dec.wrap.created_at : null;
              let handled: Handled | null = null;
              if (dec.wrap) {
                seenWrapIds.add(dec.wrap.id);
                if (dec.event._tag !== "WrapDropped")
                  handled = {
                    wrapId: dec.wrap.id,
                    createdAt: dec.wrap.created_at,
                  };
              } else {
                const at = createdAtOf(raw);
                if (wrapId && at !== null && FINAL_DROPS.has(dec.event.reason))
                  handled = { wrapId, createdAt: at };
              }
              const ev = {
                wrapId,
                rumorKind: dec.rumorKind,
                delivery,
                event: I.redactInspectorSecrets(dec.event),
              };
              emit(() => new Diag.InboxRouted(ev, dc));
              return O.some({
                wrapId,
                delivery,
                event: dec.event,
                ...confirmations(wrapAt, handled),
              });
            }),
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
    rumorId: Rid,
    clientId: Cid,
    sentAt: Sec,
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
  pubkey: Pk,
  enqueuedAt: Sec,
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
  if (!hasOpTag(operation) || !P.isObject(state) || !P.isObject(state.result))
    return job;
  const { receipt } = state.result;
  if (!P.isObject(receipt) || "_tag" in receipt) return job;
  const k = ["messageId", "reactionId"].find((x) => x in receipt);
  const up = k
    ? (({ [k]: rumorId, ...rest }) => ({ ...rest, rumorId }))(receipt)
    : receipt;
  const next = { _tag: RECEIPT_TAG[operation._tag], ...up };
  return {
    ...job,
    state: { ...state, result: { ...state.result, receipt: next } },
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
  readonly insert: (job: StoredOutboxJob) => E.Effect<void>;
  readonly update: (job: StoredOutboxJob) => E.Effect<void>;
  readonly remove: (jobId: OutboxJobId) => E.Effect<void>;
  readonly loadAll: E.Effect<ReadonlyArray<StoredOutboxJob>>;
}
const [decodeRawJobs, decodeJob, encodeJobs] = [
  I.jsonDecoder(Arr(S.Unknown)),
  S.decodeUnknownOption(PersistedOutboxJob),
  S.encodeSync(S.fromJsonString(Arr(PersistedOutboxJob))),
];
const decodeJobs = (raw: string): ReadonlyArray<StoredOutboxJob> =>
  O.getOrElse(decodeRawJobs(raw), () => []).flatMap((i) =>
    O.toArray(decodeJob(i)),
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
        E.sync(() => void jobs.set(j.jobId, j));
      return {
        insert: put,
        update: put,
        remove: (id) => E.sync(() => void jobs.delete(id)),
        loadAll: E.sync(() => [...jobs.values()]),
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
      const mutate = (
        fn: (
          xs: ReadonlyArray<StoredOutboxJob>,
        ) => ReadonlyArray<StoredOutboxJob>,
      ) => E.sync(() => slot.write(fn(load())));
      return {
        insert: (j) => mutate((xs) => [...xs, j]),
        update: (j) =>
          mutate((xs) => xs.map((x) => (x.jobId === j.jobId ? j : x))),
        remove: (id) => mutate((xs) => xs.filter((x) => x.jobId !== id)),
        loadAll: E.sync(load),
      };
    });
  }
}
const normalizeAndEncode = (
  o: OutboxOperation,
  author: D.Pubkey,
  sentAt: D.UnixSeconds,
  clientId: D.ClientId,
): { readonly normalized: OutboxOperation; readonly rumor: I.Rumor } => {
  const m = { clientId, sentAt };
  const rm = I.makeRumorMeta(author, o.draft.to, sentAt, clientId);
  const mk = <T extends OutboxOperation["_tag"], Dr>(
    _tag: T,
    draft: Dr,
    enc: Del.EncodeRumor<Dr>,
  ) => ({ normalized: { _tag, draft }, rumor: enc(draft, rm) });
  switch (o._tag) {
    case "chat.text":
      return mk(o._tag, new TextMessageDraft({ ...o.draft, ...m }), encText);
    case "chat.token":
      return mk(o._tag, new TokenMessageDraft({ ...o.draft, ...m }), encToken);
    case "chat.image":
      return mk(o._tag, new ImageMessageDraft({ ...o.draft, ...m }), encImage);
    case "chat.edit":
      return mk(o._tag, new EditMessageDraft({ ...o.draft, ...m }), encEdit);
    case "chat.delete":
      return mk(o._tag, new DeleteMessageDraft({ ...o.draft, ...m }), encDel);
    case "reaction":
      return mk(o._tag, new ReactionDraft({ ...o.draft, ...m }), encReaction);
    case "appMessage":
      return mk(o._tag, new AppMessageDraft({ ...o.draft, ...m }), encAppMsg);
  }
};
export const outboxRumorId = (
  o: OutboxOperation,
  author: D.Pubkey,
): D.RumorId | null => {
  const { clientId, sentAt } = o.draft;
  return clientId && sentAt
    ? D.RumorId.make(normalizeAndEncode(o, author, sentAt, clientId).rumor.id)
    : null;
};
interface OnlineEventTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}
const isOnlineTarget = (v: unknown): v is OnlineEventTarget =>
  P.isObject(v) &&
  typeof v.addEventListener === "function" &&
  typeof v.removeEventListener === "function";
const fifo = (jobs: ReadonlyArray<StoredOutboxJob>) =>
  [...jobs].sort((a, b) => a.enqueuedAt - b.enqueuedAt);
const makeOutbox = E.gen(function* () {
  const [store, chat, reactions, appMessages, identity, ins] = [
    yield* OutboxStore,
    yield* Chat,
    yield* Reactions,
    yield* AppMessages,
    yield* LinkstrIdentity,
    yield* Diag.Inspector.orNoop,
  ];
  const emit = (fn: () => Diag.InspectorEvent) => ins.emit(fn);
  const terminals = yield* I.acquireStreamQueue(
    Q.unbounded<OutboxResult, Cause.Done>(),
  );
  const wake = yield* E.acquireRelease(Q.sliding<void>(1), Q.shutdown);
  const target: unknown = globalThis;
  if (isOnlineTarget(target)) {
    const flush = () => void Q.offerUnsafe(wake, undefined);
    yield* E.acquireRelease(
      E.sync(() => target.addEventListener("online", flush)),
      () => E.sync(() => target.removeEventListener("online", flush)),
    );
  }
  const dispatch = (
    o: OutboxOperation,
  ): E.Effect<
    OutboxReceipt,
    D.RecipientNotReached | D.NoRelayReachable | D.WrapNotDelivered
  > =>
    o._tag === "chat.text"
      ? chat.sendText(o.draft)
      : o._tag === "chat.token"
        ? chat.sendToken(o.draft)
        : o._tag === "chat.image"
          ? chat.sendImage(o.draft)
          : o._tag === "chat.edit"
            ? chat.edit(o.draft)
            : o._tag === "chat.delete"
              ? chat.deleteMessage(o.draft)
              : o._tag === "reaction"
                ? reactions.react(o.draft)
                : appMessages.send(o.draft);
  const emitOk = (name: string, params: unknown, id: string, result: unknown) =>
    emit(
      () =>
        new Diag.PlainOperationSucceeded(
          { name, params, eventIds: [D.EventId.make(id)], result },
          dc,
        ),
    );
  const settle = (job: StoredOutboxJob, result: OutboxResult) =>
    E.gen(function* () {
      yield* store.update(
        new StoredOutboxJob({
          ...job,
          state: { _tag: "awaiting-ack", result },
        }),
      );
      yield* Q.offer(terminals, result);
      const params = { jobId: job.jobId, ref: job.ref };
      if (result._tag === "OutboxJobSucceeded")
        emitOk("outbox.job", params, result.receipt.rumorId, result);
      else
        emit(
          () =>
            new Diag.OperationFailed(
              { name: "outbox.job", params, error: result },
              dc,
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
  const runToTerminal = (job: StoredOutboxJob): E.Effect<void> =>
    E.gen(function* () {
      let backoff = Dur.seconds(1);
      for (;;) {
        const res = yield* E.exit(dispatch(job.operation));
        if (Exit.isSuccess(res))
          return yield* settle(
            job,
            new OutboxJobSucceeded({
              jobId: job.jobId,
              ref: job.ref,
              receipt: res.value,
            }),
          );
        if (Cause.hasInterruptsOnly(res.cause)) return yield* E.interrupt;
        if (O.isNone(Cause.findErrorOption(res.cause)))
          return yield* fail(job, "unexpected-error", Cause.pretty(res.cause));
        yield* E.race(E.sleep(backoff), Q.take(wake));
        backoff = Dur.min(Dur.times(backoff, 2), Dur.seconds(60));
      }
    });
  yield* E.forkScoped(
    E.gen(function* () {
      for (const job of fifo(yield* store.loadAll)) {
        if (job.state._tag === "awaiting-ack")
          yield* Q.offer(terminals, job.state.result);
        else if (job.pubkey !== identity.pubkey)
          yield* fail(
            job,
            "identity-changed",
            `enqueued under ${job.pubkey}, current identity is ${identity.pubkey}`,
          );
      }
      for (;;) {
        const job = fifo(yield* store.loadAll).find(
          (j) => j.state._tag === "queued",
        );
        if (!job) yield* Q.take(wake);
        else yield* runToTerminal(job);
      }
    }),
  );
  const enqueue = (o: OutboxOperation, ref: OutboxRef) =>
    E.gen(function* () {
      const [clientId, sentAt] = [
        o.draft.clientId ?? (yield* I.freshClientId),
        o.draft.sentAt ?? (yield* I.nowSeconds),
      ];
      const { normalized, rumor } = normalizeAndEncode(
        o,
        identity.pubkey,
        sentAt,
        clientId,
      );
      const jobId = OutboxJobId.make(crypto.randomUUID());
      const job = new StoredOutboxJob({
        jobId,
        ref,
        operation: normalized,
        pubkey: identity.pubkey,
        enqueuedAt: yield* I.nowSeconds,
        state: { _tag: "queued" },
      });
      yield* store.insert(job);
      yield* Q.offer(wake, undefined);
      const receipt = new EnqueueReceipt({
        jobId,
        ref,
        rumorId: D.RumorId.make(rumor.id),
        clientId,
        sentAt,
      });
      const params = I.redactInspectorSecrets({ ref, operation: normalized });
      emitOk("outbox.enqueue", params, rumor.id, receipt);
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
