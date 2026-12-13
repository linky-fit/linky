import { Result, Schema } from "effect";
import { decrypt } from "nostr-tools/nip44";
import {
  ClientId,
  isClientId,
  isPubkey,
  isRumorId,
  Pubkey,
  RumorId,
} from "../domain/primitives";
import type { UnixSeconds } from "../domain/primitives";
import type { DropReason } from "../inbox/events";
import {
  firstTagValue,
  firstTrimmedTagValue,
  Rumor,
  rumorWithHash,
  tagsNamed,
  tagValues,
} from "../internal/nostrEvent";
import type { NostrTags } from "../internal/nostrEvent";
import { nip44ConversationKey } from "../internal/secp256k1";
import type { LinkstrIdentityService } from "../services/LinkstrIdentity";
import { extractWholeCashuToken } from "./cashuToken";
import {
  CashuTokenText,
  DeleteMessageDraft,
  EditMessageDraft,
  ImageMessageDraft,
  MAX_GROUP_RECIPIENTS,
  MessageText,
  PrivateImage,
  TextMessageDraft,
  TokenMessageDraft,
} from "./domain";
import type { DeletedMessageKind } from "./domain";
import {
  ChatMessageDeleted,
  ChatMessageReceived,
  GroupMessageReceived,
  ImageBody,
  OwnChatMessageConfirmed,
  OwnChatMessageDeletionConfirmed,
  TextBody,
  TokenBody,
} from "./events";
import type { ChatInboxEvent, MessageBody } from "./events";

export const CHAT_TEXT_KIND = 14;
export const CHAT_IMAGE_KIND = 15;
/** NIP-09 deletion request; a `k` tag naming a chat kind tells it apart from a reaction retraction. */
export const CHAT_DELETION_KIND = 5;

const deletedKindTag: Record<DeletedMessageKind, string> = {
  text: String(CHAT_TEXT_KIND),
  image: String(CHAT_IMAGE_KIND),
};
const chatKindTags = new Set(Object.values(deletedKindTag));

const decodePrivateImage = Schema.decodeUnknownResult(PrivateImage);
const isCashuTokenText = Schema.is(CashuTokenText);

export const replyTags = (
  replyTo: RumorId | undefined,
  root: RumorId | undefined,
): NostrTags => {
  if (replyTo === undefined) return [];
  return [
    ["e", root ?? replyTo, "", "root"],
    ["e", replyTo, "", "reply"],
  ];
};

const encodeTextKindRumor = (
  draft: {
    readonly to: Pubkey;
    readonly content: string;
    readonly replyTo?: RumorId | undefined;
    readonly root?: RumorId | undefined;
  },
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
): Rumor =>
  rumorWithHash({
    pubkey: author,
    created_at: sentAt,
    kind: CHAT_TEXT_KIND,
    tags: [
      ["p", draft.to],
      ["p", author],
      ["client", clientId],
      ...replyTags(draft.replyTo, draft.root),
    ],
    content: draft.content,
  });

export const encodeTextMessageRumor = (
  draft: TextMessageDraft,
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
): Rumor => encodeTextKindRumor(draft, author, sentAt, clientId);

export const encodeTokenMessageRumor = (
  draft: TokenMessageDraft,
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
): Rumor =>
  encodeTextKindRumor(
    {
      to: draft.to,
      content: draft.token,
      ...(draft.replyTo === undefined ? {} : { replyTo: draft.replyTo }),
      ...(draft.root === undefined ? {} : { root: draft.root }),
    },
    author,
    sentAt,
    clientId,
  );

export const encodeImageMessageRumor = (
  draft: ImageMessageDraft,
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
): Rumor => {
  const { image } = draft;
  return rumorWithHash({
    pubkey: author,
    created_at: sentAt,
    kind: CHAT_IMAGE_KIND,
    tags: [
      ["p", draft.to],
      ["p", author],
      ["client", clientId],
      ["file-type", image.fileType],
      ["encryption-algorithm", image.encryptionAlgorithm],
      ["decryption-key", image.key],
      ["decryption-nonce", image.nonce],
      ["x", image.encryptedSha256],
      ["ox", image.originalSha256],
      ["size", String(image.encryptedSize)],
      ...(image.width !== undefined && image.height !== undefined
        ? [["dim", `${image.width}x${image.height}`]]
        : []),
      ...(image.fileName !== undefined ? [["name", image.fileName]] : []),
      ...(image.storageEncoding === "base64" ? [["encoding", "base64"]] : []),
      ...replyTags(draft.replyTo, draft.root),
    ],
    content: image.url,
  });
};

export const encodeEditRumor = (
  draft: EditMessageDraft,
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
): Rumor =>
  rumorWithHash({
    pubkey: author,
    created_at: sentAt,
    kind: CHAT_TEXT_KIND,
    tags: [
      ["p", draft.to],
      ["p", author],
      ["edited_from", draft.editOf],
      ["client", clientId],
    ],
    content: draft.content,
  });

export const encodeDeletionRumor = (
  draft: DeleteMessageDraft,
  author: Pubkey,
  sentAt: UnixSeconds,
  clientId: ClientId,
): Rumor =>
  rumorWithHash({
    pubkey: author,
    created_at: sentAt,
    kind: CHAT_DELETION_KIND,
    tags: [
      ["p", draft.to],
      ["p", author],
      ["e", draft.deleteOf],
      ["k", deletedKindTag[draft.deleteOfKind]],
      ["client", clientId],
    ],
    content: "",
  });

/** A kind 5 rumor whose `k` tag names a chat kind; other kind 5 rumors are reaction retractions. */
export const isChatDeletionRumor = (rumor: Rumor): boolean =>
  rumor.kind === CHAT_DELETION_KIND &&
  tagValues(rumor.tags, "k").some((value) => chatKindTags.has(value.trim()));

export const resolvePeers = (
  rumor: Rumor,
  me: Pubkey,
): Result.Result<readonly [Pubkey, ...Pubkey[]], DropReason> => {
  const members = new Set([rumor.pubkey]);
  for (const [name, key] of rumor.tags) {
    if (name !== "p") continue;
    if (!isPubkey(key)) return Result.fail("invalid-message");
    members.add(key);
    if (members.size > MAX_GROUP_RECIPIENTS + 1)
      return Result.fail("invalid-message");
  }
  if (!members.delete(me)) return Result.fail("invalid-message");
  const [first, ...others] = members;
  return first === undefined
    ? Result.fail("invalid-message")
    : Result.succeed([first, ...others]);
};

const extractEditOf = (
  tags: NostrTags,
): Result.Result<RumorId | null, DropReason> => {
  const editTag = tagsNamed(tags, "edited_from")[0];
  if (editTag === undefined) return Result.succeed(null);
  const value = editTag[1]?.trim();
  return value !== undefined && isRumorId(value)
    ? Result.succeed(value)
    : Result.fail("invalid-edit");
};

const extractReplyContext = (
  tags: NostrTags,
): { readonly replyTo: RumorId | null; readonly root: RumorId | null } => {
  const eventTags = tagsNamed(tags, "e");
  let root: RumorId | null = null;
  let replyTo: RumorId | null = null;
  let first: RumorId | null = null;
  let last: RumorId | null = null;

  for (const tag of eventTags) {
    const value = tag[1]?.trim();
    if (value === undefined || !isRumorId(value)) continue;
    first ??= value;
    last = value;
    const marker = tag[3]?.trim().toLowerCase();
    if (marker === "root") root ??= value;
    if (marker === "reply") replyTo ??= value;
  }

  if (replyTo === null && last !== null && eventTags.length > 1) replyTo = last;
  root ??= first;
  root ??= replyTo;
  return { replyTo, root };
};

// decrypt rejects a payload shorter than 132 characters or outside base64
// before it reads the key, which costs an ECDH to derive per candidate.
const mayBeNip44Payload = (payload: string): boolean =>
  payload.length >= 132 && /^[A-Za-z0-9+/]+={0,2}$/.test(payload);

const isNestedPayload = (
  content: string,
  identity: LinkstrIdentityService,
  candidates: ReadonlyArray<Pubkey>,
): boolean => {
  const payload = content.trim();
  if (!mayBeNip44Payload(payload)) return false;
  const uniqueCandidates = new Set<Pubkey>();
  for (const candidate of candidates) {
    if (uniqueCandidates.has(candidate)) continue;
    uniqueCandidates.add(candidate);
    try {
      decrypt(payload, nip44ConversationKey(identity.secretKey, candidate));
      return true;
    } catch {
      continue;
    }
  }
  return false;
};

const textBody = (content: string): MessageBody => {
  const candidate = extractWholeCashuToken(content);
  if (candidate !== null && isCashuTokenText(candidate)) {
    return new TokenBody({ token: candidate });
  }
  return new TextBody({ text: content });
};

const parseDimensions = (
  text: string | null,
): { width: number; height: number } | null => {
  const match = /^(\d+)x(\d+)$/i.exec(text ?? "");
  if (!match) return null;
  const width = Number.parseInt(match[1] ?? "", 10);
  const height = Number.parseInt(match[2] ?? "", 10);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
};

const decodeImageBody = (
  rumor: Rumor,
): Result.Result<MessageBody, DropReason> => {
  const url = rumor.content.trim();
  const fileType = firstTrimmedTagValue(rumor.tags, "file-type");
  const encryptionAlgorithm = firstTrimmedTagValue(
    rumor.tags,
    "encryption-algorithm",
  );
  const key = firstTrimmedTagValue(rumor.tags, "decryption-key");
  const nonce = firstTrimmedTagValue(rumor.tags, "decryption-nonce");
  const encryptedSha256 = firstTrimmedTagValue(rumor.tags, "x");
  const originalSha256 = firstTrimmedTagValue(rumor.tags, "ox");
  const sizeText = firstTrimmedTagValue(rumor.tags, "size");
  const dimensionText = firstTrimmedTagValue(rumor.tags, "dim");
  const fileName = firstTrimmedTagValue(rumor.tags, "name");
  const encoding = firstTrimmedTagValue(rumor.tags, "encoding");
  const dimensions = parseDimensions(dimensionText);
  const encryptedSize = Number.parseInt(sizeText ?? "", 10);
  const storageEncoding =
    encoding === "base64" ? "base64" : encoding === null ? "raw" : null;

  if (
    url === "" ||
    fileType === null ||
    encryptionAlgorithm !== "aes-gcm" ||
    key === null ||
    nonce === null ||
    encryptedSha256 === null ||
    originalSha256 === null ||
    storageEncoding === null ||
    !Number.isFinite(encryptedSize) ||
    encryptedSize <= 0 ||
    (dimensionText !== null && dimensions === null)
  ) {
    return Result.fail("invalid-image");
  }

  return Result.match(
    decodePrivateImage({
      url,
      fileType,
      encryptionAlgorithm,
      key: key.toLowerCase(),
      nonce: nonce.toLowerCase(),
      encryptedSha256: encryptedSha256.toLowerCase(),
      originalSha256: originalSha256.toLowerCase(),
      encryptedSize: Math.trunc(encryptedSize),
      ...(dimensions ?? {}),
      ...(fileName === null ? {} : { fileName }),
      storageEncoding,
    }),
    {
      onFailure: () => Result.fail("invalid-image"),
      onSuccess: (image) => Result.succeed(new ImageBody({ image })),
    },
  );
};

export const decodeChatRumor = (
  rumor: Rumor,
  identity: LinkstrIdentityService,
  wrapPubkey: Pubkey,
): Result.Result<ChatInboxEvent, DropReason> =>
  Result.gen(function* () {
    const [peer, ...others] = yield* resolvePeers(rumor, identity.pubkey);
    const editOf = yield* extractEditOf(rumor.tags);
    const messageId = rumor.id;
    if (!isRumorId(messageId)) {
      return yield* Result.fail<DropReason>("invalid-message");
    }

    let body: MessageBody;
    if (rumor.kind === CHAT_TEXT_KIND) {
      if (!rumor.content.trim())
        return yield* Result.fail<DropReason>("empty-message");
      if (
        isNestedPayload(rumor.content, identity, [
          rumor.pubkey,
          peer,
          wrapPubkey,
        ])
      ) {
        return yield* Result.fail<DropReason>("nested-payload");
      }
      if (others.length > 0) {
        const { replyTo, root } = extractReplyContext(rumor.tags);
        return new GroupMessageReceived({
          messageId,
          from: rumor.pubkey,
          members: [identity.pubkey, peer, ...others].sort(),
          ...(editOf
            ? {
                text: "",
                subject: null,
                action: {
                  kind: "edit" as const,
                  target: editOf,
                  text: MessageText.make(rumor.content.trim()),
                },
              }
            : {
                text: rumor.content,
                subject: firstTagValue(rumor.tags, "subject"),
                replyTo: replyTo ?? undefined,
                root: root ?? undefined,
              }),
          sentAt: rumor.created_at,
        });
      }
      body = textBody(rumor.content);
    } else if (rumor.kind === CHAT_IMAGE_KIND && others.length === 0) {
      body = yield* decodeImageBody(rumor);
    } else {
      return yield* Result.fail<DropReason>("unsupported-kind");
    }

    const { replyTo, root } =
      editOf === null
        ? extractReplyContext(rumor.tags)
        : { replyTo: null, root: null };
    const clientTag = firstTagValue(rumor.tags, "client");
    const clientId =
      clientTag !== null && isClientId(clientTag) ? clientTag : null;
    if (rumor.pubkey === identity.pubkey) {
      return new OwnChatMessageConfirmed({
        messageId,
        to: peer,
        body,
        replyTo,
        root,
        editOf,
        clientId,
        sentAt: rumor.created_at,
      });
    }

    return new ChatMessageReceived({
      messageId,
      from: peer,
      body,
      replyTo,
      root,
      editOf,
      clientId,
      sentAt: rumor.created_at,
    });
  });

export const decodeChatDeletionRumor = (
  rumor: Rumor,
  me: Pubkey,
): Result.Result<ChatInboxEvent, DropReason> =>
  Result.gen(function* () {
    const [peer, ...others] = yield* resolvePeers(rumor, me);
    const deleteOf = firstTrimmedTagValue(rumor.tags, "e");
    const deletionId = rumor.id;
    if (deleteOf === null || !isRumorId(deleteOf) || !isRumorId(deletionId)) {
      return yield* Result.fail<DropReason>("invalid-deletion");
    }
    if (others.length > 0) {
      return new GroupMessageReceived({
        messageId: deletionId,
        members: [me, peer, ...others].sort(),
        from: rumor.pubkey,
        sentAt: rumor.created_at,
        text: "",
        subject: null,
        action: { kind: "delete", target: deleteOf },
      });
    }
    if (rumor.pubkey === me) {
      const clientTag = firstTagValue(rumor.tags, "client");
      return new OwnChatMessageDeletionConfirmed({
        deletionId,
        deleteOf,
        to: peer,
        clientId:
          clientTag !== null && isClientId(clientTag) ? clientTag : null,
        sentAt: rumor.created_at,
      });
    }
    return new ChatMessageDeleted({
      deletionId,
      deleteOf,
      from: peer,
      sentAt: rumor.created_at,
    });
  });
