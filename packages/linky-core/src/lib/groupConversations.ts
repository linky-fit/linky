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
import { sameItems } from "../utils/structuralSharing";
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
  const updates = changes.get(message.messageId) ?? [];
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

// The last result per message, so a message nothing new happened to keeps its object and its row does not render again.
const changedMessages = new WeakMap<
  GroupText,
  { me: Pubkey; applied: readonly Change[]; value: GroupText }
>();

const cachedChanges = (
  message: GroupText,
  changes: ReadonlyMap<RumorId, Change[]>,
  me: Pubkey,
): GroupText => {
  const updates = changes.get(message.messageId);
  if (!updates) return message;
  const applied = updates.flatMap((update) => [
    update,
    ...(changes.get(update.id) ?? []),
  ]);
  const cached = changedMessages.get(message);
  if (cached?.me === me && sameItems(cached.applied, applied))
    return cached.value;
  const value = applyChanges(message, changes, me);
  changedMessages.set(message, { me, applied, value });
  return value;
};

// A NIP-17 subject can accompany ordinary text. Only Linky's announcement replaces the bubble.
const renameAnnouncements = Object.values(translations).map(
  ({ groupRenamedMessage }) => groupRenamedMessage,
);

const decodeRow = ({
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
}: StoredText) => {
  if (!sentAtSec || !isPubkey(author) || !isRumorId(rumorId)) return null;
  const keys = Option.getOrNull(decodeMembers(members));
  if (
    !keys ||
    !keys.includes(author) ||
    keys.length < 3 ||
    keys.length > MAX_GROUP_RECIPIENTS + 1 ||
    new Set(keys).size !== keys.length
  )
    return null;
  const base = { id: groupId(keys), keys, author };
  if (action !== null) {
    const parsed = Option.getOrNull(decodeAction(action));
    if (!parsed) return null;
    const change: Change = {
      id: rumorId,
      author,
      action: parsed,
      time: sentAtSec,
    };
    return { ...base, change };
  }
  const file = image && Option.getOrNull(decodeImage(image));
  if (!text && (!file || file.encryptedSize > MAX_STORED_ATTACHMENT_BYTES))
    return null;
  const name = subject?.trim() || null;
  const message: GroupText = {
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
  };
  return { ...base, message, name };
};

// linksync gives a changed row a new object, so what one row holds is decoded once.
const decodedRows = new WeakMap<StoredText, ReturnType<typeof decodeRow>>();

const cachedRow = (row: StoredText) => {
  const cached = decodedRows.get(row);
  if (cached !== undefined) return cached;
  const decoded = decodeRow(row);
  decodedRows.set(row, decoded);
  return decoded;
};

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
  for (const row of newestFirst) {
    const decoded = cachedRow(row);
    if (!decoded || blocked.has(decoded.author) || !decoded.keys.includes(me))
      continue;
    const { id, keys } = decoded;
    if ("change" in decoded) {
      const { change } = decoded;
      const byTarget = changes.get(id) ?? new Map<RumorId, Change[]>();
      const updates = byTarget.get(change.action.target) ?? [];
      updates.push(change);
      byTarget.set(change.action.target, updates);
      changes.set(id, byTarget);
      continue;
    }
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
    group.subject ??= decoded.name;
    group.messages.push(decoded.message);
  }
  for (const group of groups.values()) {
    const byTarget = changes.get(group.id);
    if (byTarget)
      group.messages = group.messages.map((message) =>
        cachedChanges(message, byTarget, me),
      );
  }
  return [...groups.values()];
};
