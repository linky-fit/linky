import type { MessageRecord, ReactionRecord } from "@linky-fit/linksync";
import { AsyncResult, Atom } from "effect/reactivity";
import { buildUnknownContactId } from "../../lib/contactIdentity";
import { isIdentityChangeMessageContent } from "../../lib/identityChangeMessage";
import {
  dedupeChatMessages,
  dedupeNostrMessagesByPriority,
} from "../../lib/messageHelpers";
import * as MR from "../../lib/messageRows";
import { isOnchainTransferPaymentContent } from "../../lib/onchainOperator";
import { storedReactionKey } from "../../lib/reactionInbox";
import type {
  LocalNostrMessage,
  LocalNostrReaction,
} from "../../types/appTypes";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import * as SS from "../../utils/structuralSharing";
import { trimString as tr } from "../../utils/validation";
import { contactRowsAtom, conversationRowsAtom } from "../contacts/readModel";
import { asyncVal, keepRead, platformAtom, selfOf } from "../platform";
import { liveAtom, liveRowsAtom, liveTableAtom } from "../session/live";
import {
  conversationsRepositoryAtom,
  linkyStoreAtom,
  unknownSendersRepositoryAtom,
} from "../session/store";
const NO_ROWS: readonly never[] = [];
const NO_MSGS: LocalNostrMessage[] = [];
const pushTo = <V>(m: Map<string, V[]>, k: string, v: V) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};
const operatorChatIdsAtom = keepRead((get): ReadonlySet<string> => {
  const op = get(platformAtom).config.onchainOperator;
  const ids = new Set<string>();
  if (op !== null) {
    for (const c of get(contactRowsAtom))
      if (normalizeNpubIdentifier(c.npub ?? "") === op.npub) ids.add(c.id);
    const unk = buildUnknownContactId(op.pubkey);
    if (unk !== null) ids.add(unk);
  }
  return SS.keepUnchangedSet(selfOf<ReadonlySet<string>>(get), ids);
});
export const isShownInChatAtom = keepRead((get) => {
  const opIds = get(operatorChatIdsAtom);
  return (m: Pick<LocalNostrMessage, "contactId" | "content">) =>
    !opIds.has(m.contactId.trim()) ||
    !isOnchainTransferPaymentContent(m.content);
});
const msgRowsRes = liveAtom(
  conversationsRepositoryAtom,
  (c) => c.messages,
  "messages",
);
export const messageRowsAtom = keepRead(
  (get): readonly MessageRecord[] | null => asyncVal(get(msgRowsRes)),
);
export const messagesLoadedAtom = keepRead(
  (get) => get(messageRowsAtom) !== null,
);
const reactionRowsAtom = liveRowsAtom(
  liveAtom(conversationsRepositoryAtom, (c) => c.reactions, "reactions"),
);
const removedReactionRowsAtom = liveRowsAtom(
  liveAtom(
    conversationsRepositoryAtom,
    (c) => ({ all: c.removedReactions, subscribe: c.reactions.subscribe }),
    "removedReactions",
  ),
);
const unknownSenderRowsAtom = liveTableAtom(
  unknownSendersRepositoryAtom,
  "unknownSenders",
);
const visSinceDeps = keepRead((get) =>
  AsyncResult.all([get(conversationsRepositoryAtom), get(linkyStoreAtom)]),
);
const visSinceRes = liveAtom(
  visSinceDeps,
  ([c, s]) => ({
    all: c.visibleSinceSec,
    subscribe: (fn) => {
      const a = s.subscribePointers(fn);
      const b = s.subscribeHydration(fn);
      return () => (a(), b());
    },
  }),
  "messagesVisibleSinceSec",
);
export const messagesVisibleSinceSecAtom = keepRead((get) =>
  asyncVal(get(visSinceRes)),
);
const contactByConvAtom = keepRead((get): ReadonlyMap<string, string> => {
  const next = MR.contactIdByConversationId(
    get(conversationRowsAtom),
    get(contactRowsAtom),
  );
  return SS.keepUnchangedMap(
    selfOf<ReadonlyMap<string, string>>(get),
    next instanceof Map ? next : new Map(next),
  );
});
const msgCache = new WeakMap<
  Omit<MessageRecord, "conversationId">,
  { cid: string | undefined; value: LocalNostrMessage | null }
>();
const cachedMsg = (
  row: Omit<MessageRecord, "conversationId">,
  cid: string | undefined,
) => {
  const hit = msgCache.get(row);
  if (hit !== undefined && hit.cid === cid) return hit.value;
  const value = MR.toLocalNostrMessage(row, cid);
  msgCache.set(row, { cid, value });
  return value;
};
export const contactMessagesAtom = keepRead((get) => {
  const byConv = get(contactByConvAtom);
  const parsed: LocalNostrMessage[] = [];
  for (const r of get(messageRowsAtom) ?? NO_ROWS) {
    const m = cachedMsg(
      r,
      r.conversationId === null ? undefined : byConv.get(r.conversationId),
    );
    if (m) parsed.push(m);
  }
  return dedupeNostrMessagesByPriority(parsed);
});
export const localMessagesAtom = keepRead((get) => {
  const msgs = get(contactMessagesAtom);
  const unks = get(unknownSenderRowsAtom);
  const merged =
    unks.length === 0
      ? msgs
      : dedupeNostrMessagesByPriority([
          ...msgs,
          ...unks.flatMap((r) => {
            const m = cachedMsg(
              r,
              buildUnknownContactId(r.peerPubkey) ?? undefined,
            );
            return m ? [m] : [];
          }),
        ]);
  return SS.keepUnchangedRows(selfOf<LocalNostrMessage[]>(get), merged);
});
const byIdAtom = keepRead(
  (get) => new Map(get(localMessagesAtom).map((m) => [m.id, m])),
);
const storedMsgFam = Atom.family((id: string) =>
  Atom.readable((get) => get(byIdAtom).get(id) ?? null),
);
const nullMsgAtom = Atom.readable((): LocalNostrMessage | null => null);
export const storedMessageAtom = (id: string | null) =>
  id === null ? nullMsgAtom : storedMsgFam(id);
export const storedReactionsAtom = keepRead((get) => {
  const keyOf = (r: ReactionRecord) =>
    storedReactionKey(r.reactorPubkey, r.wrapId);
  const deletedKeys = new Set<string>();
  const seenKeys = new Set<string>();
  for (const r of get(removedReactionRowsAtom)) {
    const k = keyOf(r);
    if (k) {
      deletedKeys.add(k);
      seenKeys.add(k);
    }
  }
  const reactions: LocalNostrReaction[] = [];
  for (const r of get(reactionRowsAtom)) {
    const k = keyOf(r);
    if (k) seenKeys.add(k);
    const n = MR.toLocalNostrReaction(r);
    if (n) reactions.push(n);
  }
  return { deletedKeys, reactions, seenKeys };
});
export const localReactionsAtom = keepRead((get) => {
  const stored = get(storedReactionsAtom);
  const parsed: LocalNostrReaction[] = [];
  const wraps = new Set<string>();
  const clients = new Set<string>();
  for (const r of stored.reactions) {
    const w = tr(r.wrapId);
    const k = storedReactionKey(r.reactorPubkey, w);
    const c = tr(r.clientId);
    if (
      (k !== null && stored.deletedKeys.has(k)) ||
      (w && wraps.has(w)) ||
      (c && clients.has(c))
    )
      continue;
    if (w) wraps.add(w);
    if (c) clients.add(c);
    parsed.push(r);
  }
  parsed.sort((a, b) => a.createdAtSec - b.createdAtSec);
  return SS.keepUnchangedRows(selfOf<LocalNostrReaction[]>(get), parsed);
});
type ByContact = Readonly<{
  messagesByContactId: ReadonlyMap<string, LocalNostrMessage[]>;
  lastMessageByContactId: ReadonlyMap<string, LocalNostrMessage>;
  recentMessages: readonly LocalNostrMessage[];
}>;
export const messagesByContactAtom = keepRead((get): ByContact => {
  const prev = selfOf<ByContact>(get);
  const msgs = get(localMessagesAtom);
  const isShown = get(isShownInChatAtom);
  const byContact = new Map<string, LocalNostrMessage[]>();
  const lastBy = new Map<string, LocalNostrMessage>();
  for (const m of msgs) {
    const id = tr(m.contactId);
    if (!id) continue;
    pushTo(byContact, id, m);
    if (!isIdentityChangeMessageContent(m.content) && isShown(m))
      lastBy.set(id, m);
  }
  const recent = msgs.slice(-100).reverse();
  return {
    messagesByContactId: SS.keepUnchangedLists(
      prev?.messagesByContactId,
      byContact,
    ),
    lastMessageByContactId: lastBy,
    recentMessages:
      prev && SS.sameItems(prev.recentMessages, recent)
        ? prev.recentMessages
        : recent,
  };
});
const contactMsgsFam = Atom.family((cid: string) =>
  Atom.readable(
    (get) => get(messagesByContactAtom).messagesByContactId.get(cid) ?? NO_MSGS,
  ),
);
const chatMsgsFam = Atom.family((cid: string) =>
  Atom.readable((get) =>
    dedupeChatMessages(get(contactMsgsFam(cid)).filter(get(isShownInChatAtom))),
  ),
);
const emptyChatAtom = Atom.readable(() => NO_MSGS);
export const chatMessagesAtom = (
  cid: string | null,
): Atom.Atom<LocalNostrMessage[]> => {
  const id = tr(cid);
  return id ? chatMsgsFam(id) : emptyChatAtom;
};
export const reactionsByMessageIdAtom = keepRead((get) => {
  const byMsg = new Map<string, LocalNostrReaction[]>();
  for (const r of get(localReactionsAtom)) {
    const id = tr(r.messageId);
    if (id) pushTo(byMsg, id, r);
  }
  return SS.keepUnchangedLists(
    selfOf<ReadonlyMap<string, LocalNostrReaction[]>>(get),
    byMsg,
  );
});
