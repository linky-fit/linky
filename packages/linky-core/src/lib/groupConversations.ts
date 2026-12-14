import {
  GroupAction,
  isPubkey,
  isRumorId,
  MAX_GROUP_RECIPIENTS,
  PaymentRequestPayloadText,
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
import type { ChatReactionChip } from "../types/appTypes";
import { aggregateReactions } from "./chatReactions";
import { runWrite } from "./storeWrite";
import { extractCashuTokenFromText } from "./tokenText";
import { parseCashuPaymentRequestMessage } from "./paymentRequestMessage";

export interface GroupText {
  readonly messageId: RumorId;
  readonly from: Pubkey;
  readonly text: string;
  readonly sentAt: number;
  readonly replyTo: RumorId | null;
  readonly root: RumorId | null;
  readonly edited: boolean;
  readonly deleted: boolean;
  readonly reactions: readonly ChatReactionChip[];
  readonly myReactionId: RumorId | null;
  readonly lastActionAt: number;
  /** The name this message gave the group, when it changed the one before it. */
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
      return { ...message, text: "", deleted: true };
    if (action.kind === "edit" && author === message.from && !result.edited) {
      result.text = action.text;
      result.edited = true;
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
      reactorPubkey: author,
      emoji: action.emoji,
      createdAtSec: time,
    });
  }
  result.reactions = aggregateReactions(reactions, me);
  return result;
};

/**
 * Keeps `renamedTo` only on the messages whose subject changed the group's
 * name. The first message names the group as it starts it, and clients that
 * repeat the subject on every message rename nothing.
 */
const markRenames = (newestFirst: GroupText[]) => {
  let name: string | null = null;
  for (let index = newestFirst.length - 1; index >= 0; index--) {
    const message = newestFirst[index];
    if (!message) continue;
    const subject = message.renamedTo;
    const renamed =
      subject !== null && subject !== name && index < newestFirst.length - 1;
    if (subject !== null) name = subject;
    if (!renamed && subject !== null)
      newestFirst[index] = { ...message, renamedTo: null };
  }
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
  for (const {
    members,
    author,
    text,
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
    if (!text) continue;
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
    group.subject ??= subject?.trim() || null;
    group.messages.push({
      messageId: rumorId,
      from: author,
      text,
      sentAt: sentAtSec,
      replyTo: isRumorId(replyTo) ? replyTo : null,
      root: isRumorId(root) ? root : null,
      reactions: [],
      myReactionId: null,
      lastActionAt: 0,
      edited: false,
      deleted: false,
      renamedTo: subject?.trim() || null,
    });
  }
  for (const group of groups.values()) {
    const byTarget = changes.get(group.id);
    if (byTarget)
      group.messages = group.messages.map((message) =>
        applyChanges(message, byTarget, me),
      );
    markRenames(group.messages);
  }
  return [...groups.values()];
};
