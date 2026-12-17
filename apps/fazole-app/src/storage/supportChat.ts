import type { ClientId, Pubkey, RumorId } from "@linky-fit/linkstr";
import {
  createIdFromString,
  directConversationIdFor,
  nostrMessageIdFor,
  type ConversationsRepository,
  type MessageRecord,
  type ShardDbError,
} from "@linky-fit/linksync";
import { parseCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { decodePaymentRequestPayload } from "@linky-fit/linkshu/payment-request";
import { Effect } from "effect";
import type {
  SupportChat,
  SupportMessage,
  SupportMessageStatus,
  SupportPayment,
  SupportRequest,
} from "../domain";

// Support is no contact of the merchant's; the id only anchors its direct conversation.
const supportContactId = createIdFromString<"Contact">("fazole/support");
const supportConversationId = directConversationIdFor(supportContactId);

/** A message of the support chat as it travelled over Nostr. */
export interface SupportMessageRecord {
  readonly rumorId: RumorId;
  readonly direction: "in" | "out";
  readonly text: string;
  readonly createdAtSec: number;
  /** Who wrote it: support for `in`, the merchant for `out`. */
  readonly author: Pubkey;
  readonly status: SupportMessageStatus;
  readonly clientId: ClientId | null;
}

const directionOf = (row: MessageRecord) =>
  row.direction === "in" ? "in" : row.direction === "out" ? "out" : null;

const statusOf = (row: MessageRecord): SupportMessageStatus =>
  row.status === "pending"
    ? "pending"
    : row.status === "failed"
      ? "failed"
      : "sent";

/** A request support sent; payable only when its payment goes back to support itself. */
const requestOf = (
  text: string,
  author: string | null,
): SupportRequest | null => {
  const request = parseCashuPaymentRequestMessage(text);
  if (request === null) return null;
  return {
    requestId: request.requestId,
    amountSats: request.amount,
    description: request.description,
    payable:
      request.amount !== null &&
      request.requestId !== null &&
      request.transportPubkeyHex !== null &&
      request.transportPubkeyHex === author,
  };
};

const paymentOf = (text: string): SupportPayment | null => {
  const payload = decodePaymentRequestPayload(text);
  return payload === null
    ? null
    : { requestId: payload.requestId, sats: payload.amount };
};

const toSupportMessage = (row: MessageRecord): SupportMessage | null => {
  const direction = directionOf(row);
  if (direction === null || row.content === null || row.createdAtSec === null)
    return null;
  return {
    id: row.id,
    direction,
    text: row.content,
    createdAtSec: row.createdAtSec,
    status: statusOf(row),
    request: direction === "in" ? requestOf(row.content, row.pubkey) : null,
    payment: direction === "out" ? paymentOf(row.content) : null,
  };
};

export const readSupportChat = (
  conversations: ConversationsRepository,
): Effect.Effect<SupportChat> =>
  Effect.map(
    Effect.all([
      conversations.messagesIn(supportConversationId),
      conversations.byId(supportConversationId),
      conversations.visibleSinceSec,
    ]),
    ([rows, conversation, visibleSinceSec]) => {
      // Nostr times are whole seconds; the row's own millisecond time orders a burst.
      const messages = [...rows]
        .sort(
          (a, b) =>
            (a.createdAtSec ?? 0) - (b.createdAtSec ?? 0) ||
            a.createdAt.localeCompare(b.createdAt),
        )
        .flatMap((row) => toSupportMessage(row) ?? []);
      const seenSec = Math.max(
        conversation?.lastSeenAtSec ?? 0,
        visibleSinceSec ?? 0,
      );
      return {
        messages,
        unread: messages.some(
          (message) =>
            message.direction === "in" && message.createdAtSec > seenSec,
        ),
      };
    },
  );

/**
 * Stores a message under its rumor id, so a replayed inbox, an own echo and
 * another device storing the same message all land on one row. Returns
 * whether it wrote; an existing row is left as it is.
 */
export const storeSupportMessage = (
  conversations: ConversationsRepository,
  message: SupportMessageRecord,
): Effect.Effect<boolean, ShardDbError> =>
  Effect.flatMap(conversations.ensureDirect(supportContactId), () =>
    conversations.messages.insertIfAbsent({
      id: nostrMessageIdFor(message.rumorId),
      conversationId: supportConversationId,
      direction: message.direction,
      content: message.text,
      wrapId: `pending:${message.rumorId}`,
      rumorId: message.rumorId,
      pubkey: message.author,
      createdAtSec: message.createdAtSec,
      status: message.status,
      ...(message.clientId === null ? {} : { clientId: message.clientId }),
    }),
  );

/** Moves an own message on from `pending`; a sent message stays sent. */
export const setSupportMessageStatus = (
  conversations: ConversationsRepository,
  match: { readonly rumorId: RumorId } | { readonly clientId: ClientId },
  status: SupportMessageStatus,
): Effect.Effect<void, ShardDbError> =>
  Effect.flatMap(conversations.messagesIn(supportConversationId), (rows) => {
    const wanted: string = "rumorId" in match ? match.rumorId : match.clientId;
    const row = rows.find(
      (candidate) =>
        ("rumorId" in match ? candidate.rumorId : candidate.clientId) ===
        wanted,
    );
    return row === undefined || row.status === status || row.status === "sent"
      ? Effect.void
      : conversations.messages
          .update(row.id, { status })
          .pipe(Effect.catchTag("RowNotFound", () => Effect.void));
  });

/** Marks support's messages up to `atSec` read. */
export const markSupportChatSeen = (
  conversations: ConversationsRepository,
  atSec: number,
): Effect.Effect<void, ShardDbError> =>
  Effect.flatMap(conversations.ensureDirect(supportContactId), () =>
    conversations
      .markSeen(supportConversationId, atSec)
      .pipe(Effect.catchTag("RowNotFound", () => Effect.void)),
  );
