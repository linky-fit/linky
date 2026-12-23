import {
  GroupAction,
  isPubkey,
  isRumorId,
  MAX_GROUP_RECIPIENTS,
  PaymentRequestPayloadText,
  PrivateImage,
  Pubkey,
  type GroupMessageReceived,
  type RumorId,
} from "@linky-fit/linkstr";
import {
  nostrMessageIdFor,
  type GroupMessageRow,
  type GroupMessagesRepository,
} from "@linky-fit/linksync";
import { Effect, Option, Schema } from "effect";
import { translations } from "../i18n/index";
import type { ChatReactionChip } from "../types/appTypes";
import { aggregateReactions } from "./chatReactions";
import { runWrite } from "./storeWrite";
import { extractCashuTokenFromText } from "./tokenText";
import { parseCashuPaymentRequestMessage } from "./paymentRequestMessage";
import {
  MAX_STORED_ATTACHMENT_BYTES,
  privateImagePayload,
  type PrivateImageMessagePayload,
} from "./privateImageMessage";

const storedImage = Schema.fromJsonString(PrivateImage);
const encodeImage = Schema.encodeSync(storedImage);
const decodeImage = Schema.decodeUnknownOption(storedImage);

export interface GroupText {
  readonly messageId: RumorId;
  readonly from: Pubkey;
  readonly text: string;
  readonly image: PrivateImageMessagePayload | null;
  readonly sentAt: number;
  readonly replyTo: RumorId | null;
  readonly root: RumorId | null;
  readonly edited: boolean;
  readonly deleted: boolean;
  readonly reactions: readonly ChatReactionChip[];
  readonly reactionEvents: readonly {
    id: RumorId;
    reactorPubkey: Pubkey;
    emoji: string;
    createdAtSec: number;
  }[];
  readonly myReactionId: RumorId | null;
  readonly lastActionAt: number;
  /** The new name announced by a dedicated rename message. */
  readonly renamedTo: string | null;
}

export interface GroupConversation {
  readonly id: string;
  readonly recipients: readonly Pubkey[];
  readonly messages: readonly GroupText[];
  readonly subject: string | null;
}

export const groupId = (members: readonly Pubkey[]) =>
  JSON.stringify([...members].sort());

export const storeGroupMessage = (
  repository: GroupMessagesRepository,
  event: GroupMessageReceived,
) =>
  runWrite(
    repository
      .insertIfAbsent({
        id: nostrMessageIdFor(event.messageId),
        author: event.from,
        rumorId: event.messageId,
        members: groupId(event.members),
        ...(event.action
          ? { action: JSON.stringify(event.action) }
          : event.image
            ? { image: encodeImage(event.image) }
            : { text: event.text }),
        ...(event.replyTo ? { replyTo: event.replyTo } : {}),
        ...(event.root ? { root: event.root } : {}),
        sentAtSec: event.sentAt,
        ...(event.subject ? { subject: event.subject } : {}),
      })
      .pipe(Effect.asVoid),
  );

export const isGroupPayment = (text: string) =>
  /cashu[AB][a-zA-Z0-9_-]{20}/.test(text) ||
  extractCashuTokenFromText(text) !== null ||
  Schema.is(PaymentRequestPayloadText)(text) ||
  parseCashuPaymentRequestMessage(text) !== null;

const decodeMembers = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Pubkey)),
);
const decodeAction = Schema.decodeUnknownOption(
  Schema.fromJsonString(GroupAction),
);
type StoredText = Pick<
  GroupMessageRow,
  | "members"
  | "author"
  | "text"
  | "image"
  | "sentAtSec"
  | "rumorId"
  | "subject"
  | "action"
  | "replyTo"
  | "root"
>;

interface Change {
  id: RumorId;
  author: Pubkey;
  time: number;
  action: GroupAction;
}

const applyChanges = (
  message: GroupText,
  changes: ReadonlyMap<RumorId, Change[]>,
  me: Pubkey,
): GroupText => {
  const updates = changes.get(message.messageId);
  if (!updates) return message;
  const result = { ...message };
  const seen = new Set<Pubkey>();
  const reactions = [];
  for (const { id, author, action, time } of updates) {
    if (author === me)
      result.lastActionAt = Math.max(result.lastActionAt, time);
    if (action.kind === "delete" && author === message.from)
      return {
        ...message,
        text: "",
        image: null,
        deleted: true,
        renamedTo: null,
      };
    if (
      action.kind === "edit" &&
      author === message.from &&
      !message.image &&
      !result.edited
    ) {
      result.text = action.text;
      result.edited = true;
      result.renamedTo = null;
    }
    if (action.kind !== "reaction" || seen.has(author)) continue;
    // A retracted latest reaction must not uncover the one it replaced.
    seen.add(author);
    if (
      changes
        .get(id)
        ?.some(
          (change) =>
            change.action.kind === "retract" && change.author === author,
        )
    )
      continue;
    if (author === me) result.myReactionId = id;
    reactions.push({
      id,
      reactorPubkey: author,
      emoji: action.emoji,
      createdAtSec: time,
    });
  }
  result.reactionEvents = reactions;
  result.reactions = aggregateReactions(reactions, me);
  return result;
};

// A NIP-17 subject can accompany ordinary text. Only Linky's announcement replaces the bubble.
const renameAnnouncements = Object.values(translations).map(
  ({ groupRenamedMessage }) => groupRenamedMessage,
);

export const groupConversations = (
  rows: readonly StoredText[],
  me: Pubkey,
  blocked: ReadonlySet<Pubkey>,
): GroupConversation[] => {
  const groups = new Map<
    string,
    {
      id: string;
      recipients: Pubkey[];
      messages: GroupText[];
      subject: string | null;
    }
  >();
  const changes = new Map<string, Map<RumorId, Change[]>>();
  const newestFirst = [...rows].sort(
    (a, b) =>
      (b.sentAtSec ?? 0) - (a.sentAtSec ?? 0) ||
      (a.rumorId ?? "").localeCompare(b.rumorId ?? ""),
  );
  for (const {
    members,
    author,
    text,
    image,
    sentAtSec,
    rumorId,
    subject,
    action,
    replyTo,
    root,
  } of newestFirst) {
    if (
      !sentAtSec ||
      !isPubkey(author) ||
      blocked.has(author) ||
      !isRumorId(rumorId)
    )
      continue;
    const keys = Option.getOrNull(decodeMembers(members));
    if (
      !keys ||
      !keys.includes(me) ||
      !keys.includes(author) ||
      keys.length < 3 ||
      keys.length > MAX_GROUP_RECIPIENTS + 1 ||
      new Set(keys).size !== keys.length
    )
      continue;
    const id = groupId(keys);
    if (action !== null) {
      const parsed = Option.getOrNull(decodeAction(action));
      if (!parsed) continue;
      const byTarget = changes.get(id) ?? new Map<RumorId, Change[]>();
      const updates = byTarget.get(parsed.target) ?? [];
      updates.push({ id: rumorId, author, action: parsed, time: sentAtSec });
      byTarget.set(parsed.target, updates);
      changes.set(id, byTarget);
      continue;
    }
    const file = image && Option.getOrNull(decodeImage(image));
    if (!text && (!file || file.encryptedSize > MAX_STORED_ATTACHMENT_BYTES))
      continue;
    let group = groups.get(id);
    if (!group) {
      group = {
        id,
        recipients: keys.filter((key) => key !== me).sort(),
        subject: null,
        messages: [],
      };
      groups.set(id, group);
    }
    const name = subject?.trim() || null;
    group.subject ??= name;
    group.messages.push({
      messageId: rumorId,
      from: author,
      text: text ?? "",
      image: !text && file ? privateImagePayload(file) : null,
      sentAt: sentAtSec,
      replyTo: isRumorId(replyTo) ? replyTo : null,
      root: isRumorId(root) ? root : null,
      reactions: [],
      reactionEvents: [],
      myReactionId: null,
      lastActionAt: 0,
      edited: false,
      deleted: false,
      renamedTo:
        name &&
        !replyTo &&
        renameAnnouncements.some(
          (template) => template.replace("{name}", () => name) === text,
        )
          ? name
          : null,
    });
  }
  for (const group of groups.values()) {
    const byTarget = changes.get(group.id);
    if (byTarget)
      group.messages = group.messages.map((message) =>
        applyChanges(message, byTarget, me),
      );
  }
  return [...groups.values()];
};
