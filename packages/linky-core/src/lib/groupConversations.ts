import {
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
import { runWrite } from "./storeWrite";
import { extractCashuTokenFromText } from "./tokenText";
import { parseCashuPaymentRequestMessage } from "./paymentRequestMessage";

export interface GroupText {
  readonly messageId: RumorId;
  readonly from: Pubkey;
  readonly text: string;
  readonly sentAt: number;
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
        text: event.text,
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
type StoredText = Pick<
  GroupMessageRow,
  "members" | "author" | "text" | "sentAtSec" | "rumorId" | "subject"
>;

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
  } of newestFirst) {
    if (
      !text ||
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
    });
  }
  return [...groups.values()];
};
