import type { MessageRecord, ReactionRecord } from "@linky-fit/linksync";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  keepUnchangedLists,
  keepUnchangedMap,
  keepUnchangedRows,
  keepUnchangedSet,
  sameItems,
} from "../../utils/structuralSharing";
import { trimString } from "../../utils/validation";
import { buildUnknownContactId } from "../../lib/contactIdentity";
import {
  dedupeChatMessages,
  dedupeNostrMessagesByPriority,
} from "../../lib/messageHelpers";
import {
  contactIdByConversationId,
  toLocalNostrMessage,
  toLocalNostrReaction,
} from "../../lib/messageRows";
import { storedReactionKey } from "../../lib/reactionInbox";
import { isIdentityChangeMessageContent } from "../../lib/identityChangeMessage";
import { platformAtom } from "../platform";
import {
  isOnchainTransferPaymentContent,
  type OnchainOperator,
} from "../../lib/onchainOperator";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import type {
  LocalNostrMessage,
  LocalNostrReaction,
} from "../../types/appTypes";
import {
  contactRowsAtom,
  contactRowsResultAtom,
  conversationRowsAtom,
  conversationRowsResultAtom,
  liveRowsAtom,
} from "../contacts/readModel";
import { liveAtom } from "../session/live";
import {
  conversationsRepositoryAtom,
  groupMessagesRepositoryAtom,
  linkyStoreAtom,
  unknownSendersRepositoryAtom,
} from "../session/store";

const NO_ROWS: ReadonlyArray<never> = [];
const NO_MESSAGES: LocalNostrMessage[] = [];

/** The contact ids the operator's chat is stored under: its saved contacts' and, before one is saved, the unknown sender's. */
export const onchainOperatorChatIds = (
  operator: OnchainOperator | null,
  contacts: ReadonlyArray<{
    readonly id: string;
    readonly npub: string | null;
  }>,
): ReadonlySet<string> => {
  if (operator === null) return new Set();
  const ids = new Set(
    contacts.flatMap((contact) =>
      normalizeNpubIdentifier(contact.npub ?? "") === operator.npub
        ? [contact.id]
        : [],
    ),
  );
  const unknownId = buildUnknownContactId(operator.pubkey);
  if (unknownId !== null) ids.add(unknownId);
  return ids;
};

/**
 * Whether a message shows in the chat: the Cashu of an on-chain transfer with
 * the operator shows on the transfer instead. Only what the chat displays is
 * filtered; the wallet still claims it from the unfiltered messages.
 */
export const isShownInChat =
  (operatorChatIds: ReadonlySet<string>) =>
  (message: Pick<LocalNostrMessage, "contactId" | "content">): boolean =>
    !operatorChatIds.has(message.contactId.trim()) ||
    !isOnchainTransferPaymentContent(message.content);

const operatorChatIdsAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlySet<string> => {
    const ids = onchainOperatorChatIds(
      get(platformAtom).config.onchainOperator,
      get(contactRowsAtom),
    );
    return keepUnchangedSet(
      Option.getOrUndefined(get.self<ReadonlySet<string>>()),
      ids instanceof Set ? ids : new Set(ids),
    );
  }),
);

export const isShownInChatAtom = Atom.keepAlive(
  Atom.readable((get) => isShownInChat(get(operatorChatIdsAtom))),
);

const groupMessageRowsResultAtom = liveAtom(
  groupMessagesRepositoryAtom,
  (repository) => repository,
  "groupMessages",
);

export const groupMessageRowsAtom = Atom.make((get) =>
  Option.getOrUndefined(AsyncResult.value(get(groupMessageRowsResultAtom))),
);

// Older devices can sync a second copy of a group rumor into a direct conversation.
const groupRumorsAtom = Atom.make(
  (get) => new Set(get(groupMessageRowsAtom)?.map((row) => row.rumorId)),
);

const messageRowsResultAtom = liveAtom(
  conversationsRepositoryAtom,
  (conversations) => conversations.messages,
  "messages",
);

/** The stored messages of saved contacts; null until the first read answers. */
export const messageRowsAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlyArray<MessageRecord> | null =>
    Option.getOrNull(AsyncResult.value(get(messageRowsResultAtom))),
  ),
);

/** Whether the saved contacts' messages were read once. */
export const messagesLoadedAtom = Atom.keepAlive(
  Atom.readable((get): boolean => get(messageRowsAtom) !== null),
);

const reactionRowsAtom = liveRowsAtom(
  liveAtom(
    conversationsRepositoryAtom,
    (conversations) => conversations.reactions,
    "reactions",
  ),
);

const removedReactionRowsAtom = liveRowsAtom(
  liveAtom(
    conversationsRepositoryAtom,
    (conversations) => ({
      all: conversations.removedReactions,
      subscribe: conversations.reactions.subscribe,
    }),
    "removedReactions",
  ),
);

const unknownSenderRowsResultAtom = liveAtom(
  unknownSendersRepositoryAtom,
  (unknownSenders) => unknownSenders,
  "unknownSenders",
);

const unknownSenderRowsAtom = liveRowsAtom(unknownSenderRowsResultAtom);

/** Whether every read behind `localMessagesAtom` answered or failed, so a message missing there is not merely unread. */
export const localMessagesSettledAtom = Atom.keepAlive(
  Atom.readable(
    (get): boolean =>
      !AsyncResult.isInitial(get(messageRowsResultAtom)) &&
      !AsyncResult.isInitial(get(contactRowsResultAtom)) &&
      !AsyncResult.isInitial(get(conversationRowsResultAtom)) &&
      !AsyncResult.isInitial(get(unknownSenderRowsResultAtom)),
  ),
);

const visibleSinceDepsAtom = Atom.keepAlive(
  Atom.readable((get) =>
    AsyncResult.all({
      conversations: get(conversationsRepositoryAtom),
      store: get(linkyStoreAtom),
    }),
  ),
);

const visibleSinceSecResultAtom = liveAtom(
  visibleSinceDepsAtom,
  ({ conversations, store }) => ({
    all: conversations.visibleSinceSec,
    // `visibleSinceSec` only changes when the oldest visible messages shard changes or finishes hydrating.
    subscribe: (listener) => {
      const stopPointers = store.subscribePointers(listener);
      const stopHydration = store.subscribeHydration(listener);
      return () => {
        stopPointers();
        stopHydration();
      };
    },
  }),
  "messagesVisibleSinceSec",
);

/** See `ConversationsRepository.visibleSinceSec`; null until read. */
export const messagesVisibleSinceSecAtom = Atom.keepAlive(
  Atom.readable((get) =>
    Option.getOrNull(AsyncResult.value(get(visibleSinceSecResultAtom))),
  ),
);

const contactIdByConversationIdAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlyMap<string, string> => {
    const next = contactIdByConversationId(
      get(conversationRowsAtom),
      get(contactRowsAtom),
    );
    return keepUnchangedMap(
      Option.getOrUndefined(get.self<ReadonlyMap<string, string>>()),
      next instanceof Map ? next : new Map(next),
    );
  }),
);

// Unchanged `MessageRecord` objects from the table cache reuse their parsed `LocalNostrMessage`.
const localMessageCache = new WeakMap<
  Omit<MessageRecord, "conversationId">,
  {
    readonly contactId: string | undefined;
    readonly value: LocalNostrMessage | null;
  }
>();

const cachedLocalMessage = (
  row: Omit<MessageRecord, "conversationId">,
  contactId: string | undefined,
): LocalNostrMessage | null => {
  const cached = localMessageCache.get(row);
  if (cached !== undefined && cached.contactId === contactId)
    return cached.value;
  const value = toLocalNostrMessage(row, contactId);
  localMessageCache.set(row, { contactId, value });
  return value;
};

/** The messages of saved contacts, oldest first. */
export const contactMessagesAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const contactByConversation = get(contactIdByConversationIdAtom);
    const rows = get(messageRowsAtom) ?? NO_ROWS;
    const groupRumors = get(groupRumorsAtom);
    const parsed: LocalNostrMessage[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!;
      if (row.rumorId && groupRumors.has(row.rumorId)) continue;
      const normalized = cachedLocalMessage(
        row,
        row.conversationId === null
          ? undefined
          : contactByConversation.get(row.conversationId),
      );
      if (normalized) parsed.push(normalized);
    }
    return dedupeNostrMessagesByPriority(parsed);
  }),
);

/** Every local message, unknown senders' included, oldest first. */
export const localMessagesAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const contactMessages = get(contactMessagesAtom);
    const unknownRows = get(unknownSenderRowsAtom);
    const groupRumors = get(groupRumorsAtom);
    const merged =
      unknownRows.length === 0
        ? contactMessages
        : dedupeNostrMessagesByPriority([
            ...contactMessages,
            ...unknownRows.flatMap((row) => {
              if (row.rumorId && groupRumors.has(row.rumorId)) return [];
              const message = cachedLocalMessage(
                row,
                buildUnknownContactId(row.peerPubkey) ?? undefined,
              );
              return message ? [message] : [];
            }),
          ]);
    return keepUnchangedRows(
      Option.getOrUndefined(get.self<LocalNostrMessage[]>()),
      merged,
    );
  }),
);

const localMessagesByIdAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlyMap<string, LocalNostrMessage> => {
    const byId = new Map<string, LocalNostrMessage>();
    const messages = get(localMessagesAtom);
    for (let i = 0; i < messages.length; i += 1) {
      const message = messages[i]!;
      byId.set(message.id, message);
    }
    return byId;
  }),
);

const storedMessageFamily = Atom.family((messageId: string) =>
  Atom.readable((get) => get(localMessagesByIdAtom).get(messageId) ?? null),
);

const noStoredMessageAtom = Atom.readable((): LocalNostrMessage | null => null);

/** The local message with id `messageId`; null without an id or while there is none. */
export const storedMessageAtom = (
  messageId: string | null,
): Atom.Atom<LocalNostrMessage | null> =>
  messageId === null ? noStoredMessageAtom : storedMessageFamily(messageId);

export interface StoredReactions {
  /** Keys of reactions whose removal is stored, possibly before they arrived. */
  readonly deletedKeys: ReadonlySet<string>;
  readonly reactions: ReadonlyArray<LocalNostrReaction>;
  /** Keys of every stored reaction and removal. */
  readonly seenKeys: ReadonlySet<string>;
}

export const storedReactionsAtom = Atom.keepAlive(
  Atom.readable((get): StoredReactions => {
    const keyOf = (row: ReactionRecord): string | null =>
      storedReactionKey(row.reactorPubkey, row.wrapId);
    const deletedKeys = new Set<string>();
    const seenKeys = new Set<string>();
    for (const row of get(removedReactionRowsAtom)) {
      const key = keyOf(row);
      if (!key) continue;
      deletedKeys.add(key);
      seenKeys.add(key);
    }
    const reactions: LocalNostrReaction[] = [];
    for (const row of get(reactionRowsAtom)) {
      const key = keyOf(row);
      if (key) seenKeys.add(key);
      const normalized = toLocalNostrReaction(row);
      if (normalized) reactions.push(normalized);
    }
    return { deletedKeys, reactions, seenKeys };
  }),
);

/** The reactions still standing, one per wrap and client id, oldest first. */
export const localReactionsAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const stored = get(storedReactionsAtom);
    const parsed: LocalNostrReaction[] = [];
    const seenWrapIds = new Set<string>();
    const seenClientIds = new Set<string>();
    for (const normalized of stored.reactions) {
      const wrapId = trimString(normalized.wrapId);
      const key = storedReactionKey(normalized.reactorPubkey, wrapId);
      if (key !== null && stored.deletedKeys.has(key)) continue;
      if (wrapId && seenWrapIds.has(wrapId)) continue;
      if (wrapId) seenWrapIds.add(wrapId);

      const clientId = trimString(normalized.clientId);
      if (clientId && seenClientIds.has(clientId)) continue;
      if (clientId) seenClientIds.add(clientId);

      parsed.push(normalized);
    }
    parsed.sort((a, b) => a.createdAtSec - b.createdAtSec);
    return keepUnchangedRows(
      Option.getOrUndefined(get.self<LocalNostrReaction[]>()),
      parsed,
    );
  }),
);

const RECENT_MESSAGES = 100;
const RECENT_STORED_MS = 24 * 60 * 60 * 1000;

export interface MessagesByContact {
  readonly messagesByContactId: ReadonlyMap<string, LocalNostrMessage[]>;
  /** The newest message per contact that is not an identity change notice. */
  readonly lastMessageByContactId: ReadonlyMap<string, LocalNostrMessage>;
  /**
   * The newest hundred messages and all stored within a day, newest first: a
   * backlog brings older ones along whose tokens are still to be received.
   */
  readonly recentMessages: ReadonlyArray<LocalNostrMessage>;
}

export const messagesByContactAtom = Atom.keepAlive(
  Atom.readable((get): MessagesByContact => {
    const previous = Option.getOrUndefined(get.self<MessagesByContact>());
    const messages = get(localMessagesAtom);
    const isShownInChat = get(isShownInChatAtom);
    const byContact = new Map<string, LocalNostrMessage[]>();
    const lastBy = new Map<string, LocalNostrMessage>();

    for (const message of messages) {
      const id = trimString(message.contactId);
      if (!id) continue;

      const list = byContact.get(id);
      if (list) list.push(message);
      else byContact.set(id, [message]);

      if (
        !isIdentityChangeMessageContent(message.content) &&
        isShownInChat(message)
      ) {
        lastBy.set(id, message);
      }
    }

    const storedSince = new Date(Date.now() - RECENT_STORED_MS).toISOString();
    const recentMessages = messages
      .filter(
        ({ createdAt = "" }, index) =>
          index >= messages.length - RECENT_MESSAGES ||
          createdAt >= storedSince,
      )
      .reverse();

    return {
      messagesByContactId: keepUnchangedLists(
        previous?.messagesByContactId,
        byContact,
      ),
      lastMessageByContactId: lastBy,
      recentMessages:
        previous && sameItems(previous.recentMessages, recentMessages)
          ? previous.recentMessages
          : recentMessages,
    };
  }),
);

const contactMessagesFamily = Atom.family((contactId: string) =>
  Atom.readable(
    (get) =>
      get(messagesByContactAtom).messagesByContactId.get(contactId) ??
      NO_MESSAGES,
  ),
);

const chatMessagesFamily = Atom.family((contactId: string) =>
  Atom.readable((get) => {
    const isShownInChat = get(isShownInChatAtom);
    return dedupeChatMessages(
      get(contactMessagesFamily(contactId)).filter(isShownInChat),
    );
  }),
);

const noChatMessagesAtom = Atom.readable(() => NO_MESSAGES);

/**
 * One contact's conversation, without duplicate copies of a message; it
 * changes only with that conversation.
 */
export const chatMessagesAtom = (
  contactId: string | null,
): Atom.Atom<LocalNostrMessage[]> => {
  const id = trimString(contactId);
  return id ? chatMessagesFamily(id) : noChatMessagesAtom;
};

export const reactionsByMessageIdAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const previous = Option.getOrUndefined(
      get.self<ReadonlyMap<string, LocalNostrReaction[]>>(),
    );
    const byMessage = new Map<string, LocalNostrReaction[]>();
    for (const reaction of get(localReactionsAtom)) {
      const messageId = trimString(reaction.messageId);
      if (!messageId) continue;
      const list = byMessage.get(messageId);
      if (list) list.push(reaction);
      else byMessage.set(messageId, [reaction]);
    }
    return keepUnchangedLists(previous, byMessage);
  }),
);
