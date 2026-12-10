import { isRumorId } from "@linky-fit/linkstr";
import {
  ContactId,
  createId,
  directConversationIdFor,
  MessageId,
  nostrMessageIdFor,
  RowNotFound,
  type ConversationsRepository,
  type UnknownSendersRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { diag, msSince } from "../../diagnostics/diagnosticsLog";
import { diagEffect } from "../../diagnostics/evoluDiagnostics";
import { reportAppLog } from "../../inspector/appLog";
import { makeLocalId, trimString } from "../../utils/validation";
import {
  isUnknownContactId,
  readUnknownContactIdPubkey,
} from "../../lib/contactIdentity";
import {
  dedupeNostrMessagesByPriority,
  getLocalNostrMessageClientKey,
} from "../../lib/messageHelpers";
import {
  localMessageFrom,
  toMessagePatch,
  toMessageWriteRow,
  toUnknownSenderWriteRow,
} from "../../lib/messageRows";
import { buildMessageUpdate } from "../../lib/messageUpdates";
import {
  FOR_NOW,
  NO_WRITE,
  runWrite,
  type WriteOutcome,
} from "../../lib/storeWrite";
import type {
  AppendedRow,
  AppendLocalNostrMessage,
  LocalNostrMessage,
  NewLocalNostrMessage,
  UpdateLocalNostrMessage,
} from "../../types/appTypes";
import { sessionAtom, sessionSecrets } from "../session/session";
import {
  conversationsRepositoryAtom,
  SessionSignedOut,
  unknownSendersRepositoryAtom,
} from "../session/store";

export interface StoredMessage {
  readonly message: LocalNostrMessage;
  readonly written: Promise<WriteOutcome>;
}

/** Local message writes, shared by the messaging hooks and the wallet commands. */
export interface ChatWrites {
  /** Stores a message unless the latest messages already hold it. */
  readonly appendLocalNostrMessage: AppendLocalNostrMessage;
  /**
   * How a latest message's row is stored: an incoming row's insert outcome
   * while that is pending (for now if it fails), otherwise final.
   */
  readonly writtenOf: (messageId: string) => Promise<WriteOutcome>;
  readonly updateLocalNostrMessage: UpdateLocalNostrMessage;
  /** Stores a message as it is, without checking for a stored copy; null when it is not storable. */
  readonly storeMessage: (
    message: NewLocalNostrMessage,
  ) => StoredMessage | null;
  /** Runs a message or reaction write after every write queued before it. */
  readonly queueWrite: (
    what: string,
    effect: Effect.Effect<void, unknown>,
  ) => Promise<WriteOutcome>;
  /** The last read of the stored messages plus what was appended since. */
  readonly latestMessages: () => readonly LocalNostrMessage[];
  /** Replaces the latest messages with a fresh read of the store. */
  readonly syncLatestMessages: (messages: readonly LocalNostrMessage[]) => void;
  /** Calls the listener with the contact id of every message appended from now on. */
  readonly onMessageAppended: (
    listener: (contactId: string) => void,
  ) => () => void;
}

const NOT_APPENDED: AppendedRow = { id: "", written: NO_WRITE };

const toText = (value: unknown): string =>
  typeof value === "string" ? value : "";

const parseContactId = (value: string): ContactId | null => {
  const result = ContactId.fromUnknown(value);
  return result.ok ? result.value : null;
};

const parseMessageId = (value: string): MessageId | null => {
  const result = MessageId.fromUnknown(value);
  return result.ok ? result.value : null;
};

/** The id every device gives a message from Nostr; null for a send that has no rumor yet. */
const nostrMessageIdOf = (message: NewLocalNostrMessage): MessageId | null => {
  const rumorId = trimString(message.rumorId);
  return isRumorId(rumorId) ? nostrMessageIdFor(rumorId) : null;
};

export const makeChatWrites = ({
  conversations,
  unknownSenders,
}: {
  readonly conversations: ConversationsRepository;
  readonly unknownSenders: UnknownSendersRepository;
}): ChatWrites => {
  // One write at a time, so an update finds a row inserted just before it
  // and skips what an earlier update wrote (a send's echo and outbox result).
  let writeQueue: Promise<void> = Promise.resolve();
  let queuedWrites = 0;
  const queueWrite: ChatWrites["queueWrite"] = (what, effect) => {
    const queuedAt = performance.now();
    const queuedBehind = queuedWrites;
    queuedWrites += 1;
    const outcome = writeQueue.then(async () => {
      const startedAt = performance.now();
      const settled = await runWrite(effect);
      queuedWrites -= 1;
      diag("chatWrite", {
        what,
        ok: settled.ok,
        queuedBehind,
        waitedMs: Math.round(startedAt - queuedAt),
        ms: msSince(startedAt),
      });
      return settled;
    });
    writeQueue = outcome.then((settled) => {
      if (settled.ok) return;
      console.warn(`[linky][messages] ${what} write failed`, settled);
    });
    return outcome;
  };

  let latest: readonly LocalNostrMessage[] = [];
  const pendingInserts = new Map<string, Promise<WriteOutcome>>();
  const appendedListeners = new Set<(contactId: string) => void>();

  const insertNostrMessage = (
    message: NewLocalNostrMessage,
    id: MessageId,
    wrapId: string,
  ): StoredMessage | null => {
    const contactId = parseContactId(trimString(message.contactId));
    if (!contactId) return null;
    const row = toMessageWriteRow(
      id,
      directConversationIdFor(contactId),
      message,
      wrapId,
    );
    if (!row) return null;
    return {
      message: localMessageFrom(message, id, wrapId),
      written: queueWrite(
        "message",
        Effect.flatMap(
          diagEffect(
            "chatWrite.ensureDirect",
            { message: id },
            conversations.ensureDirect(contactId),
          ),
          () =>
            diagEffect(
              "chatWrite.insertIfAbsent",
              { message: id },
              conversations.messages.insertIfAbsent(row),
            ),
        ),
      ),
    };
  };

  const insertUnknownSenderMessage = (
    message: NewLocalNostrMessage,
    id: MessageId,
    wrapId: string,
  ): StoredMessage | null => {
    const peerPubkey = readUnknownContactIdPubkey(message.contactId);
    if (!peerPubkey) return null;
    const row = toUnknownSenderWriteRow(id, peerPubkey, message, wrapId);
    if (!row) return null;
    const written = queueWrite(
      "unknown sender message",
      Effect.flatMap(unknownSenders.insertIfAbsent(row), (stored) =>
        Effect.sync(() => {
          if (!stored) return;
          reportAppLog({
            tag: "unknownSenders.messageStored",
            summary: `Stored ${row.direction === "in" ? "a message from" : "a message to"} an unknown sender`,
            links: {
              message: id,
              pubkey: peerPubkey,
              ...(row.rumorId ? { rumor: row.rumorId } : {}),
            },
            payload: { direction: row.direction, status: row.status ?? null },
          });
        }),
      ),
    );
    return { message: localMessageFrom(message, id, wrapId), written };
  };

  const storeMessage: ChatWrites["storeMessage"] = (message) => {
    const id = nostrMessageIdOf(message) ?? createId<"Message">();
    const wrapId = trimString(message.wrapId) || `pending:${makeLocalId()}`;
    return isUnknownContactId(message.contactId)
      ? insertUnknownSenderMessage(message, id, wrapId)
      : insertNostrMessage(message, id, wrapId);
  };

  const trackIncomingInsert = (
    id: string,
    written: Promise<WriteOutcome>,
  ): void => {
    pendingInserts.set(
      id,
      written.then((outcome) => {
        pendingInserts.delete(id);
        if (outcome.ok) return outcome;
        // A copy delivered again must store the message instead of matching this row.
        latest = latest.filter((current) => current.id !== id);
        return FOR_NOW;
      }),
    );
  };

  const appendLocalNostrMessage: AppendLocalNostrMessage = (message) => {
    const contactId = trimString(message.contactId);
    const direction = trimString(message.direction);
    const content = toText(message.content);
    if (!contactId || !direction || !content.trim()) return NOT_APPENDED;
    const wrapId = trimString(message.wrapId);
    const clientKey = getLocalNostrMessageClientKey(message);
    const rumorId = trimString(message.rumorId);

    const existing = latest.find((current) => {
      if (clientKey && getLocalNostrMessageClientKey(current) === clientKey)
        return true;
      if (wrapId && trimString(current.wrapId) === wrapId) return true;
      if (rumorId && trimString(current.rumorId) === rumorId) return true;
      return (
        trimString(current.contactId) === contactId &&
        trimString(current.direction) === direction &&
        toText(current.content) === content &&
        current.createdAtSec === message.createdAtSec
      );
    });
    if (existing) {
      const id = trimString(existing.id);
      return { id, written: writtenOf(id) };
    }

    const stored = storeMessage(message);
    if (!stored) return NOT_APPENDED;
    const { id } = stored.message;
    // Messages arriving in one burst read this before the next store read.
    latest = dedupeNostrMessagesByPriority([...latest, stored.message]);
    if (direction === "in") trackIncomingInsert(id, stored.written);
    for (const listener of appendedListeners) listener(contactId);
    return { id, written: stored.written };
  };

  const writtenOf: ChatWrites["writtenOf"] = (messageId) =>
    pendingInserts.get(messageId) ?? NO_WRITE;

  const updateLocalNostrMessage: UpdateLocalNostrMessage = (id, updates) => {
    const messageId = parseMessageId(trimString(id));
    if (!messageId) return NO_WRITE;
    return queueWrite(
      "message update",
      Effect.gen(function* () {
        const unknownSenderRow = yield* unknownSenders.byId(messageId);
        const repository =
          unknownSenderRow === null ? conversations.messages : unknownSenders;
        const current =
          unknownSenderRow ?? (yield* conversations.messages.byId(messageId));
        if (current === null)
          return yield* new RowNotFound({
            scope: "messages",
            table: "message",
            id: messageId,
          });
        const payload = buildMessageUpdate(messageId, updates, current);
        if (payload === null) return;
        yield* repository.update(messageId, toMessagePatch(payload));
      }),
    );
  };

  return {
    appendLocalNostrMessage,
    latestMessages: () => latest,
    onMessageAppended: (listener) => {
      appendedListeners.add(listener);
      return () => {
        appendedListeners.delete(listener);
      };
    },
    queueWrite,
    storeMessage,
    syncLatestMessages: (messages) => {
      latest = messages;
    },
    updateLocalNostrMessage,
    writtenOf,
  };
};

/**
 * The message writes over the session's conversations, kept for the page: the
 * write queue and the latest messages outlive every screen. Signed out it
 * fails before reading the store, like `messagesCommandsAtom`.
 */
export const chatWritesAtom = Atom.keepAlive(
  Atom.readable((get) =>
    sessionSecrets(get(sessionAtom)) === null
      ? AsyncResult.fail(new SessionSignedOut())
      : AsyncResult.map(
          AsyncResult.all({
            conversations: get(conversationsRepositoryAtom),
            unknownSenders: get(unknownSendersRepositoryAtom),
          }),
          makeChatWrites,
        ),
  ),
);
