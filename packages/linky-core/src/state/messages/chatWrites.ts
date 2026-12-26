import { isRumorId, type Pubkey, type RumorId } from "@linky-fit/linkstr";
import {
  ContactId,
  createId,
  directConversationIdFor,
  MessageId,
  nostrMessageIdFor,
  RowNotFound,
  valueBytes,
  type ConversationsRepository,
  type MessageInsert,
  type UnknownSenderMessageInsert,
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
  compareMessagesByTime,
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
  MessagesWithIds,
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
  /** Takes back a message that never got on its way, so sending it again starts afresh. */
  readonly takeBackMessage: (rumorId: RumorId) => Promise<WriteOutcome>;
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
  readonly latestMessagesWithIds: MessagesWithIds;
  /** Replaces the latest messages with a fresh read of the store. */
  readonly syncLatestMessages: (messages: readonly LocalNostrMessage[]) => void;
  /** Calls the listener with the contact id of every message appended from now on. */
  readonly onMessageAppended: (
    listener: (contactId: string) => void,
  ) => () => void;
}

/**
 * Inserts waiting behind a running write are stored together, up to these
 * limits: linksync patches up to 50 changed rows into its cached table and
 * reads the whole table again past that, and a shard rotates only after a
 * batch, so its bytes stay small next to `SHARD_MAX_BYTES`.
 */
const MAX_BATCH_ROWS = 50;
const MAX_BATCH_BYTES = 64 * 1024;

type MessageInsertion =
  | { readonly contactId: ContactId; readonly row: MessageInsert }
  | { readonly peerPubkey: Pubkey; readonly row: UnknownSenderMessageInsert };

interface InsertBatch {
  readonly insertions: MessageInsertion[];
  bytes: number;
  /** The `secondInChat` of every insertion. */
  readonly seconds: Set<string>;
  /** One outcome per insertion, in order. */
  readonly outcomes: Promise<readonly WriteOutcome[]>;
}

const insertionBytes = ({ row }: MessageInsertion): number =>
  Object.values<unknown>(row).reduce<number>(
    (total, value) => total + valueBytes(value),
    0,
  );

/**
 * Messages of one chat and second sort by when their rows were stored, and the
 * rows of a batch share that time, so a batch holds only one of them.
 */
const secondInChat = (insertion: MessageInsertion): string =>
  `${"contactId" in insertion ? insertion.contactId : insertion.peerPubkey}\0${insertion.row.createdAtSec}`;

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

const reportUnknownSenderMessage = (
  peerPubkey: Pubkey,
  { id, direction, rumorId, status }: UnknownSenderMessageInsert,
): void =>
  reportAppLog({
    tag: "unknownSenders.messageStored",
    summary: `Stored ${direction === "in" ? "a message from" : "a message to"} an unknown sender`,
    links: {
      message: id,
      pubkey: peerPubkey,
      ...(rumorId ? { rumor: rumorId } : {}),
    },
    payload: { direction, status: status ?? null },
  });

export const makeChatWrites = ({
  conversations,
  unknownSenders,
}: {
  readonly conversations: ConversationsRepository;
  readonly unknownSenders: UnknownSendersRepository;
}): ChatWrites => {
  // One write at a time, so an update finds a row inserted just before it
  // and skips what an earlier update wrote (a send's echo and outbox result).
  let writeQueue: Promise<readonly WriteOutcome[]> = Promise.resolve([]);
  let queuedWrites = 0;
  const enqueue = (
    what: string,
    run: () => Promise<readonly WriteOutcome[]>,
  ): Promise<readonly WriteOutcome[]> => {
    const queuedAt = performance.now();
    const queuedBehind = queuedWrites;
    queuedWrites += 1;
    const outcomes = writeQueue.then(async () => {
      const startedAt = performance.now();
      const settled = await run();
      queuedWrites -= 1;
      const failed = settled.filter((outcome) => !outcome.ok);
      diag("chatWrite", {
        what,
        ok: failed.length === 0,
        writes: settled.length,
        queuedBehind,
        waitedMs: Math.round(startedAt - queuedAt),
        ms: msSince(startedAt),
      });
      for (const outcome of failed)
        console.warn(`[linky][messages] ${what} write failed`, outcome);
      return settled;
    });
    writeQueue = outcomes;
    return outcomes;
  };

  const storeTogether = (
    insertions: readonly MessageInsertion[],
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const known = insertions.filter((insertion) => "contactId" in insertion);
      const unknown = insertions.filter(
        (insertion) => "peerPubkey" in insertion,
      );
      const fields = { messages: insertions.length };
      if (known.length > 0) {
        yield* diagEffect(
          "chatWrite.ensureDirect",
          fields,
          Effect.forEach(
            new Set(known.map(({ contactId }) => contactId)),
            conversations.ensureDirect,
            { concurrency: "unbounded", discard: true },
          ),
        );
        yield* diagEffect(
          "chatWrite.insertAllIfAbsent",
          fields,
          conversations.messages.insertAllIfAbsent(known.map(({ row }) => row)),
        );
      }
      if (unknown.length > 0) {
        const stored = yield* unknownSenders.insertAllIfAbsent(
          unknown.map(({ row }) => row),
        );
        for (const { peerPubkey, row } of unknown)
          if (stored.has(row.id)) reportUnknownSenderMessage(peerPubkey, row);
      }
    });

  /** A batch fails as a whole, so its rows are then stored one by one. */
  const storeInsertions = async (
    insertions: readonly MessageInsertion[],
  ): Promise<readonly WriteOutcome[]> => {
    const together = await runWrite(storeTogether(insertions));
    if (together.ok || insertions.length === 1)
      return insertions.map(() => together);
    const outcomes: WriteOutcome[] = [];
    for (const insertion of insertions)
      outcomes.push(await runWrite(storeTogether([insertion])));
    return outcomes;
  };

  // The last write in the queue while it is a batch that has not started.
  let openBatch: InsertBatch | null = null;
  const startBatch = (): InsertBatch => {
    const insertions: MessageInsertion[] = [];
    const batch: InsertBatch = {
      insertions,
      bytes: 0,
      seconds: new Set(),
      outcomes: enqueue("message", () => {
        if (openBatch === batch) openBatch = null;
        return storeInsertions(insertions);
      }),
    };
    openBatch = batch;
    return batch;
  };

  const queueInsertion = async (
    insertion: MessageInsertion,
  ): Promise<WriteOutcome> => {
    const bytes = insertionBytes(insertion);
    const second = secondInChat(insertion);
    const batch =
      openBatch !== null &&
      openBatch.insertions.length < MAX_BATCH_ROWS &&
      openBatch.bytes + bytes <= MAX_BATCH_BYTES &&
      !openBatch.seconds.has(second)
        ? openBatch
        : startBatch();
    const index = batch.insertions.push(insertion) - 1;
    batch.bytes += bytes;
    batch.seconds.add(second);
    return (await batch.outcomes)[index]!;
  };

  const queueWrite: ChatWrites["queueWrite"] = async (what, effect) => {
    openBatch = null;
    const [outcome] = await enqueue(what, async () => [await runWrite(effect)]);
    return outcome!;
  };

  let latest: readonly LocalNostrMessage[] = [];
  let indexBuiltFor: readonly LocalNostrMessage[] | null = null;
  const byId = new Map<string, LocalNostrMessage[]>();
  const bySecond = new Map<number, LocalNostrMessage[]>();

  const addTo = <K>(
    index: Map<K, LocalNostrMessage[]>,
    key: K,
    message: LocalNostrMessage,
  ): void => {
    const known = index.get(key);
    if (known === undefined) index.set(key, [message]);
    else if (known.at(-1) !== message) known.push(message);
  };

  const indexById = (
    value: string | null | undefined,
    message: LocalNostrMessage,
  ): void => {
    const id = trimString(value);
    if (id) addTo(byId, id, message);
  };

  const indexMessage = (message: LocalNostrMessage): void => {
    indexById(message.wrapId, message);
    indexById(message.rumorId, message);
    indexById(message.editedFromId, message);
    indexById(message.clientId, message);
    addTo(bySecond, message.createdAtSec, message);
  };

  const ensureIndex = (): void => {
    if (indexBuiltFor === latest) return;
    byId.clear();
    bySecond.clear();
    for (let i = 0; i < latest.length; i += 1) indexMessage(latest[i]!);
    indexBuiltFor = latest;
  };

  const latestMessagesWithIds: MessagesWithIds = (ids) => {
    ensureIndex();
    const found = new Set(ids.flatMap((id) => byId.get(trimString(id)) ?? []));
    return found.size > 1
      ? latest.filter((message) => found.has(message))
      : [...found];
  };

  const insertSorted = (
    list: readonly LocalNostrMessage[],
    message: LocalNostrMessage,
  ): readonly LocalNostrMessage[] => {
    const len = list.length;
    if (len === 0 || compareMessagesByTime(list[len - 1]!, message) <= 0) {
      return [...list, message];
    }
    let lo = 0;
    let hi = len;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareMessagesByTime(list[mid]!, message) <= 0) lo = mid + 1;
      else hi = mid;
    }
    const next = list.slice();
    next.splice(lo, 0, message);
    return next;
  };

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
      written: queueInsertion({ contactId, row }),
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
    return {
      message: localMessageFrom(message, id, wrapId),
      written: queueInsertion({ peerPubkey, row }),
    };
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

    ensureIndex();
    const existing =
      (clientKey
        ? byId
            .get(trimString(message.clientId))
            ?.find(
              (known) => getLocalNostrMessageClientKey(known) === clientKey,
            )
        : undefined) ??
      byId.get(wrapId)?.find((known) => trimString(known.wrapId) === wrapId) ??
      byId
        .get(rumorId)
        ?.find((known) => trimString(known.rumorId) === rumorId) ??
      bySecond
        .get(message.createdAtSec)
        ?.find(
          (known) =>
            trimString(known.contactId) === contactId &&
            trimString(known.direction) === direction &&
            toText(known.content) === content,
        );
    if (existing) {
      const id = trimString(existing.id);
      return { id, written: writtenOf(id) };
    }

    const stored = storeMessage(message);
    if (!stored) return NOT_APPENDED;
    const { id } = stored.message;
    // Messages arriving in one burst read this before the next store read.
    latest = insertSorted(latest, stored.message);
    indexMessage(stored.message);
    indexBuiltFor = latest;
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

  const takeBackMessage: ChatWrites["takeBackMessage"] = (rumorId) => {
    const messageId = nostrMessageIdFor(rumorId);
    latest = latest.filter((current) => current.id !== messageId);
    return queueWrite(
      "message taken back",
      Effect.gen(function* () {
        const unknownSenderRow = yield* unknownSenders.byId(messageId);
        if (unknownSenderRow !== null)
          return yield* unknownSenders.remove(messageId);
        if ((yield* conversations.messages.byId(messageId)) !== null)
          yield* conversations.messages.remove(messageId);
      }),
    );
  };

  return {
    appendLocalNostrMessage,
    latestMessages: () => latest,
    latestMessagesWithIds,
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
    takeBackMessage,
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
