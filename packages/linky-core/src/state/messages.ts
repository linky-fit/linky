import * as Lstr from "@linky-fit/linkstr";
import * as S from "@linky-fit/linksync";
import type { MessageRecord, ReactionRecord } from "@linky-fit/linksync";
import * as PP from "@linky-fit/proxy-payment";
import { Effect } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { diag, diagEffect, msSince } from "../diagnostics";
import * as MR from "../lib/chat";
import * as IDM from "../lib/contacts";
import { FOR_NOW, NO_WRITE, runWrite, type WriteOutcome } from "../lib/misc";
import {
  bankPaymentOfferMessageRow,
  compareBankPaymentOfferRows,
} from "../lib/wallet";
import * as C from "../utils";
import * as Co from "./contacts";
import * as Ss from "./session";
import { ownerCommandsAtom } from "./shell";

export const bankPaymentOfferStateAtom = Ss.keep<PP.BankPaymentOfferState>(
  PP.emptyBankPaymentOfferState,
);
export const contactPubkeysAtom = Atom.readable((get) => {
  const byPk = new Map<Lstr.Pubkey, string>();
  const byId = new Map<string, Lstr.Pubkey>();
  for (const c of get(Co.contactsAtom)) {
    const id = Ss.trim(c.id);
    const npub = C.normalizeNpubIdentifier(c.npub ?? "");
    const pk = npub ? Lstr.decodeNpub(npub) : null;
    if (!id || !pk) continue;
    if (!byPk.has(pk)) byPk.set(pk, id);
    byId.set(id, pk);
  }
  return {
    contactIdFor: (pk: Lstr.Pubkey) =>
      byPk.get(pk) ?? IDM.buildUnknownContactId(pk),
    pubkeyFor: (cid: string) =>
      byId.get(cid.trim()) ?? IDM.readUnknownContactIdPubkey(cid),
  };
});
export const bankPaymentOfferMessagesAtom = Ss.keepRead((get) => {
  const myPk = get(Ss.currentPubkeyAtom);
  if (!myPk) return [];
  const { contactIdFor } = get(contactPubkeysAtom);
  return get(bankPaymentOfferStateAtom)
    .offers.flatMap((o) => {
      const id = contactIdFor(o.peer);
      return id ? [bankPaymentOfferMessageRow(o, id, myPk)] : [];
    })
    .sort(compareBankPaymentOfferRows);
});
export const bankOfferDefaultsAtom = Ss.kvSeededAtom(
  (kv) => ({
    recipientCount: PP.clampBankPaymentOfferRecipientCount(
      C.getInitialBankPaymentOfferRecipientCount(
        PP.BANK_PAYMENT_OFFER_DEFAULT_RECIPIENT_COUNT,
        kv,
      ),
    ),
    staggerDelaySec: PP.clampBankPaymentOfferStaggerDelaySec(
      C.getInitialBankPaymentOfferStaggerDelaySec(
        PP.BANK_PAYMENT_OFFER_DEFAULT_STAGGER_DELAY_SEC,
        kv,
      ),
    ),
  }),
  (kv, d) => {
    kv.setItem(
      C.BANK_PAYMENT_OFFER_RECIPIENT_COUNT_STORAGE_KEY,
      String(d.recipientCount),
    );
    kv.setItem(
      C.BANK_PAYMENT_OFFER_STAGGER_DELAY_SEC_STORAGE_KEY,
      String(d.staggerDelaySec),
    );
  },
  { persistSeed: true },
);
export interface BankPaymentOfferRequest {
  amountSat?: unknown;
  amountText: string;
  contacts: readonly C.ContactRowLike[];
  currency?: unknown;
  singleTabRiskAccepted?: boolean;
  spdPayload?: unknown;
  staggerDelaySec?: unknown;
}
export interface RequestedBankPaymentOffer {
  chatId: string;
  offerId: string;
}
export const bankOfferCommandsAtom = ownerCommandsAtom<{
  readonly requestBankPaymentOffer: (
    request: BankPaymentOfferRequest,
  ) => Promise<RequestedBankPaymentOffer | null>;
  readonly respondToBankPaymentOffer: (
    message: C.LocalNostrMessage,
    nextStatus: PP.BankOfferStatus,
    options?: PP.BankPaymentOfferResponseOptions,
  ) => Promise<boolean>;
}>();
export interface ReplyContext {
  readonly rootMessageId: string | null;
  readonly replyToContent: string | null;
  readonly replyToId: string;
}
export interface EditChatContext {
  readonly messageId: string;
  readonly originalContent: string;
  readonly rumorId: string;
}
export const chatDraftsAtom = Ss.keep<Readonly<Record<string, string>>>({});
export const withChatEntry =
  <A extends string | ReadonlyArray<File>>(chatId: string, value: A) =>
  (cur: Readonly<Record<string, A>>): Readonly<Record<string, A>> =>
    value.length === 0
      ? Object.fromEntries(Object.entries(cur).filter(([id]) => id !== chatId))
      : { ...cur, [chatId]: value };
export const chatSendBusyAtom = Ss.keep(false);
export const attachedListingsAtom = Ss.keep<
  Readonly<Record<string, Lstr.SharedListing>>
>({});
const NOT_APPENDED: C.AppendedRow = { id: "", written: NO_WRITE };
const toText = (v: unknown) => (typeof v === "string" ? v : "");
const msgKeys = (m: C.LocalNostrMessage | C.NewLocalNostrMessage) => {
  const ks: string[] = [];
  const ck = MR.getLocalNostrMessageClientKey(m);
  const w = C.trimString(m.wrapId);
  const r = C.trimString(m.rumorId);
  if (ck) ks.push(`c:${ck}`);
  if (w) ks.push(`w:${w}`);
  if (r) ks.push(`r:${r}`);
  ks.push(
    `b:${C.trimString(m.contactId)}\0${C.trimString(m.direction)}\0${m.createdAtSec}\0${toText(m.content)}`,
  );
  return ks;
};
const insertSorted = (
  list: readonly C.LocalNostrMessage[],
  m: C.LocalNostrMessage,
) => {
  const n = list.length;
  if (n === 0 || MR.compareMessagesByTime(list[n - 1]!, m) <= 0)
    return [...list, m];
  let [lo, hi] = [0, n];
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (MR.compareMessagesByTime(list[mid]!, m) <= 0) lo = mid + 1;
    else hi = mid;
  }
  const next = list.slice();
  return (next.splice(lo, 0, m), next);
};
export const makeChatWrites = ({
  conversations: convs,
  unknownSenders: unks,
}: Readonly<{
  conversations: S.ConversationsRepository;
  unknownSenders: S.UnknownSendersRepository;
}>) => {
  let writeQueue: Promise<void> = Promise.resolve();
  let queuedWrites = 0;
  const queueWrite = (
    what: string,
    eff: Effect.Effect<void, unknown>,
  ): Promise<WriteOutcome> => {
    const queuedAt = performance.now();
    const queuedBehind = queuedWrites++;
    const outcome = writeQueue.then(async () => {
      const startedAt = performance.now();
      const s = await runWrite(eff);
      queuedWrites -= 1;
      const waitedMs = Math.round(startedAt - queuedAt);
      diag("chatWrite", {
        what,
        ok: s.ok,
        queuedBehind,
        waitedMs,
        ms: msSince(startedAt),
      });
      return s;
    });
    writeQueue = outcome.then((s) => {
      if (!s.ok) console.warn(`[linky][messages] ${what} write failed`, s);
    });
    return outcome;
  };
  let latest: readonly C.LocalNostrMessage[] = [];
  let indexedFor: readonly C.LocalNostrMessage[] | null = null;
  const index = new Map<string, C.LocalNostrMessage>();
  const indexMsg = (m: C.LocalNostrMessage) => {
    for (const k of msgKeys(m)) if (!index.has(k)) index.set(k, m);
  };
  const ensureIndex = () => {
    if (indexedFor === latest) return;
    index.clear();
    latest.forEach(indexMsg);
    indexedFor = latest;
  };
  const pendingInserts = new Map<string, Promise<WriteOutcome>>();
  const listeners = new Set<(contactId: string) => void>();
  const writtenOf = (id: string) => pendingInserts.get(id) ?? NO_WRITE;
  const storeMessage = (msg: C.NewLocalNostrMessage) => {
    const rumor = C.trimString(msg.rumorId);
    const id = Lstr.isRumorId(rumor)
      ? S.nostrMessageIdFor(rumor)
      : S.createId<"Message">();
    const wrapId = C.trimString(msg.wrapId) || `pending:${C.makeLocalId()}`;
    if (IDM.isUnknownContactId(msg.contactId)) {
      const pubkey = IDM.readUnknownContactIdPubkey(msg.contactId);
      const row = pubkey && MR.toUnknownSenderWriteRow(id, pubkey, msg, wrapId);
      if (!pubkey || !row) return null;
      const dir = row.direction === "in" ? "a message from" : "a message to";
      const links = {
        message: id,
        pubkey,
        ...(row.rumorId && { rumor: row.rumorId }),
      };
      const eff = Effect.tap(unks.insertIfAbsent(row), (stored) =>
        Effect.sync(() => {
          if (stored)
            Ss.logApp(
              "unknownSenders.messageStored",
              `Stored ${dir} an unknown sender`,
              { direction: row.direction, status: row.status ?? null },
              links,
            );
        }),
      );
      return {
        message: MR.localMessageFrom(msg, id, wrapId),
        written: queueWrite("unknown sender message", Effect.asVoid(eff)),
      };
    }
    const parsed = S.ContactId.fromUnknown(C.trimString(msg.contactId));
    if (!parsed.ok) return null;
    const row = MR.toMessageWriteRow(
      id,
      S.directConversationIdFor(parsed.value),
      msg,
      wrapId,
    );
    if (!row) return null;
    const eff = Effect.flatMap(
      diagEffect(
        "chatWrite.ensureDirect",
        { message: id },
        convs.ensureDirect(parsed.value),
      ),
      () =>
        diagEffect(
          "chatWrite.insertIfAbsent",
          { message: id },
          convs.messages.insertIfAbsent(row),
        ),
    );
    return {
      message: MR.localMessageFrom(msg, id, wrapId),
      written: queueWrite("message", eff),
    };
  };
  const appendLocalNostrMessage: C.AppendLocalNostrMessage = (msg) => {
    const [cid, dir] = [
      C.trimString(msg.contactId),
      C.trimString(msg.direction),
    ];
    if (!cid || !dir || !toText(msg.content).trim()) return NOT_APPENDED;
    ensureIndex();
    for (const k of msgKeys(msg)) {
      const hit = index.get(k);
      if (hit) {
        const id = C.trimString(hit.id);
        return { id, written: writtenOf(id) };
      }
    }
    const stored = storeMessage(msg);
    if (!stored) return NOT_APPENDED;
    const { id } = stored.message;
    latest = insertSorted(latest, stored.message);
    indexMsg(stored.message);
    indexedFor = latest;
    if (dir === "in")
      pendingInserts.set(
        id,
        stored.written.then((o) => {
          pendingInserts.delete(id);
          if (o.ok) return o;
          latest = latest.filter((m) => m.id !== id);
          return FOR_NOW;
        }),
      );
    listeners.forEach((fn) => fn(cid));
    return { id, written: stored.written };
  };
  const updateLocalNostrMessage: C.UpdateLocalNostrMessage = (id, updates) => {
    const parsed = S.MessageId.fromUnknown(C.trimString(id));
    if (!parsed.ok) return NO_WRITE;
    const mid = parsed.value;
    return queueWrite(
      "message update",
      Effect.gen(function* () {
        const unk = yield* unks.byId(mid);
        const repo = unk === null ? convs.messages : unks;
        const cur = unk ?? (yield* convs.messages.byId(mid));
        if (cur === null)
          return yield* new S.RowNotFound({
            scope: "messages",
            table: "message",
            id: mid,
          });
        const payload = MR.buildMessageUpdate(mid, updates, cur);
        if (payload !== null)
          yield* repo.update(mid, MR.toMessagePatch(payload));
      }),
    );
  };
  return {
    appendLocalNostrMessage,
    latestMessages: () => latest,
    onMessageAppended: (fn: (contactId: string) => void) => (
      listeners.add(fn),
      () => void listeners.delete(fn)
    ),
    queueWrite,
    storeMessage,
    syncLatestMessages: (ms: readonly C.LocalNostrMessage[]) =>
      void (latest = ms),
    updateLocalNostrMessage,
    writtenOf,
  };
};
export type ChatWrites = ReturnType<typeof makeChatWrites>;
export const chatWritesAtom = Ss.keepRead((get) =>
  Ss.sessionSecrets(get(Ss.sessionAtom)) === null
    ? AsyncResult.fail(new Ss.SessionSignedOut())
    : AsyncResult.map(
        AsyncResult.all([
          get(Ss.conversationsRepositoryAtom),
          get(Ss.unknownSendersRepositoryAtom),
        ]),
        ([conversations, unknownSenders]) =>
          makeChatWrites({ conversations, unknownSenders }),
      ),
);
const parseCid = (v: string) => {
  const r = S.ContactId.fromUnknown(v);
  return r.ok ? r.value : null;
};
const warnWrite = <A, E>(what: string, eff: Effect.Effect<A, E>) =>
  eff.pipe(
    Effect.asVoid,
    Effect.catch((e) =>
      Effect.sync(() =>
        console.warn(`[linky][messages] ${what} write failed`, e),
      ),
    ),
  );
const makeMessagesCommands = (
  contacts: S.ContactsRepository,
  convs: S.ConversationsRepository,
  unks: S.UnknownSendersRepository,
) => {
  const moveUnknown = (pubkey: Lstr.Pubkey, target: S.ContactId) =>
    unks.moveToContact(pubkey, target).pipe(
      Effect.tap((moved) =>
        Effect.sync(() => {
          if (moved > 0)
            Ss.logApp(
              "unknownSenders.movedToContact",
              `Moved ${moved} messages of an unknown sender to their contact`,
              { moved },
              {
                pubkey,
                contact: target,
                conversation: S.directConversationIdFor(target),
              },
            );
        }),
      ),
      Effect.catch((e) =>
        Effect.sync(
          () => (
            console.warn(
              "[linky][messages] unknown sender move write failed",
              e,
            ),
            0
          ),
        ),
      ),
    );
  const moveContact = (from: string, target: S.ContactId) =>
    Effect.gen(function* () {
      const fromId = parseCid(from);
      const [rows, cs] = yield* Effect.all([convs.messages.all, convs.all]);
      const byConv = MR.contactIdByConversationId(
        cs,
        fromId ? [{ id: fromId }] : [],
      );
      const moving = rows.filter(
        (r) =>
          r.conversationId !== null && byConv.get(r.conversationId) === from,
      );
      if (!moving.length) return 0;
      const cid = S.directConversationIdFor(target);
      yield* warnWrite("message move", convs.ensureDirect(target));
      for (const r of moving)
        yield* warnWrite(
          "message move",
          convs.messages.update(r.id, { conversationId: cid }),
        );
      return moving.length;
    });
  let moves: Promise<void> = Promise.resolve();
  return {
    reassignContactMessages: (fromId: string, toId: string) => {
      const from = C.trimString(fromId);
      const target = parseCid(C.trimString(toId));
      if (!from || !target || from === target) return Promise.resolve(0);
      const pk = IDM.readUnknownContactIdPubkey(from);
      const mv = moves.then(() =>
        Effect.runPromise(
          pk ? moveUnknown(pk, target) : moveContact(from, target),
        ),
      );
      moves = mv.then(
        () => {},
        () => {},
      );
      return mv;
    },
    appendIdentityChangeNotices: ({
      changedAtSec,
      identitySource: source,
    }: {
      readonly changedAtSec: number;
      readonly identitySource: IDM.IdentityChangeMessageSource;
    }) => {
      if (!Number.isFinite(changedAtSec) || changedAtSec <= 0)
        return Promise.resolve();
      return Effect.runPromise(
        Effect.gen(function* () {
          const [rows, cs, cRows] = yield* Effect.all([
            convs.messages.all,
            convs.all,
            contacts.all,
          ]);
          const byConv = MR.contactIdByConversationId(cs, cRows);
          const wraps = new Set<string>();
          const cids = new Set<string>();
          for (const r of rows) {
            wraps.add(C.trimString(r.wrapId));
            const cid =
              r.conversationId === null
                ? undefined
                : byConv.get(r.conversationId);
            const m = MR.toLocalNostrMessage(r, cid);
            if (m && !IDM.isIdentityChangeMessageContent(m.content))
              cids.add(m.contactId);
          }
          const content = IDM.buildIdentityChangeMessageContent({
            changedAtSec,
            source,
          });
          for (const text of cids) {
            const contactId = parseCid(text);
            if (!contactId) continue;
            const wrapId = IDM.buildIdentityChangeMessageWrapId({
              changedAtSec,
              contactId,
              source,
            });
            if (wraps.has(wrapId)) continue;
            const row = MR.toMessageWriteRow(
              S.createId<"Message">(),
              S.directConversationIdFor(contactId),
              {
                contactId,
                content,
                createdAtSec: Math.trunc(changedAtSec),
                direction: "out",
                localOnly: true,
                pubkey: "",
                rumorId: null,
                wrapId,
              },
              wrapId,
            );
            if (row)
              yield* warnWrite(
                "message",
                Effect.flatMap(convs.ensureDirect(contactId), () =>
                  convs.messages.insertIfAbsent(row),
                ),
              );
          }
        }).pipe(
          Effect.timeout("2 seconds"),
          Effect.catchCause((c) =>
            Effect.sync(() =>
              console.warn(
                "[linky][messages] identity change notices failed",
                c,
              ),
            ),
          ),
        ),
      );
    },
  };
};
export const messagesCommandsAtom = Atom.readable((get) =>
  Ss.sessionSecrets(get(Ss.sessionAtom)) === null
    ? AsyncResult.fail(new Ss.SessionSignedOut())
    : AsyncResult.map(
        AsyncResult.all([
          get(Ss.contactsRepositoryAtom),
          get(Ss.conversationsRepositoryAtom),
          get(Ss.unknownSendersRepositoryAtom),
        ]),
        ([c, cs, u]) => makeMessagesCommands(c, cs, u),
      ),
);
const NO_ROWS: readonly never[] = [];
const NO_MSGS: C.LocalNostrMessage[] = [];
const pushTo = <V>(m: Map<string, V[]>, k: string, v: V) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};
const operatorChatIdsAtom = Ss.keepRead((get): ReadonlySet<string> => {
  const op = get(Ss.platformAtom).config.onchainOperator;
  const ids = new Set<string>();
  if (op !== null) {
    for (const c of get(Co.contactRowsAtom))
      if (C.normalizeNpubIdentifier(c.npub ?? "") === op.npub) ids.add(c.id);
    const unk = IDM.buildUnknownContactId(op.pubkey);
    if (unk !== null) ids.add(unk);
  }
  return C.keepUnchangedSet(Ss.selfOf<ReadonlySet<string>>(get), ids);
});
export const isShownInChatAtom = Ss.keepRead((get) => {
  const opIds = get(operatorChatIdsAtom);
  return (m: Pick<C.LocalNostrMessage, "contactId" | "content">) =>
    !opIds.has(m.contactId.trim()) ||
    !C.isOnchainTransferPaymentContent(m.content);
});
const msgRowsRes = Ss.liveAtom(
  Ss.conversationsRepositoryAtom,
  (c) => c.messages,
  "messages",
);
export const messageRowsAtom = Ss.keepRead(
  (get): readonly MessageRecord[] | null => Ss.asyncVal(get(msgRowsRes)),
);
export const messagesLoadedAtom = Ss.keepRead(
  (get) => get(messageRowsAtom) !== null,
);
const reactionRowsAtom = Ss.liveRowsAtom(
  Ss.liveAtom(Ss.conversationsRepositoryAtom, (c) => c.reactions, "reactions"),
);
const removedReactionRowsAtom = Ss.liveRowsAtom(
  Ss.liveAtom(
    Ss.conversationsRepositoryAtom,
    (c) => ({ all: c.removedReactions, subscribe: c.reactions.subscribe }),
    "removedReactions",
  ),
);
const unknownSenderRowsAtom = Ss.liveTableAtom(
  Ss.unknownSendersRepositoryAtom,
  "unknownSenders",
);
const visSinceDeps = Ss.keepRead((get) =>
  AsyncResult.all([
    get(Ss.conversationsRepositoryAtom),
    get(Ss.linkyStoreAtom),
  ]),
);
const visSinceRes = Ss.liveAtom(
  visSinceDeps,
  ([c, s]) => ({
    all: c.visibleSinceSec,
    subscribe: (fn) => {
      const [a, b] = [s.subscribePointers(fn), s.subscribeHydration(fn)];
      return () => (a(), b());
    },
  }),
  "messagesVisibleSinceSec",
);
export const messagesVisibleSinceSecAtom = Ss.keepRead((get) =>
  Ss.asyncVal(get(visSinceRes)),
);
const contactByConvAtom = Ss.keepRead((get): ReadonlyMap<string, string> => {
  const next = MR.contactIdByConversationId(
    get(Co.conversationRowsAtom),
    get(Co.contactRowsAtom),
  );
  return C.keepUnchangedMap(
    Ss.selfOf<ReadonlyMap<string, string>>(get),
    next instanceof Map ? next : new Map(next),
  );
});
const msgCache = new WeakMap<
  Omit<MessageRecord, "conversationId">,
  { cid: string | undefined; value: C.LocalNostrMessage | null }
>();
const cachedMsg = (
  row: Omit<MessageRecord, "conversationId">,
  cid: string | undefined,
) => {
  const hit = msgCache.get(row);
  if (hit !== undefined && hit.cid === cid) return hit.value;
  const value = MR.toLocalNostrMessage(row, cid);
  return (msgCache.set(row, { cid, value }), value);
};
export const contactMessagesAtom = Ss.keepRead((get) => {
  const byConv = get(contactByConvAtom);
  const parsed: C.LocalNostrMessage[] = [];
  for (const r of get(messageRowsAtom) ?? NO_ROWS) {
    const m = cachedMsg(
      r,
      r.conversationId === null ? undefined : byConv.get(r.conversationId),
    );
    if (m) parsed.push(m);
  }
  return MR.dedupeNostrMessagesByPriority(parsed);
});
export const localMessagesAtom = Ss.keepRead((get) => {
  const msgs = get(contactMessagesAtom);
  const unks = get(unknownSenderRowsAtom);
  const merged = !unks.length
    ? msgs
    : MR.dedupeNostrMessagesByPriority([
        ...msgs,
        ...unks.flatMap(
          (r) =>
            cachedMsg(
              r,
              IDM.buildUnknownContactId(r.peerPubkey) ?? undefined,
            ) ?? [],
        ),
      ]);
  return C.keepUnchangedRows(Ss.selfOf<C.LocalNostrMessage[]>(get), merged);
});
export const storedReactionsAtom = Ss.keepRead((get) => {
  const keyOf = (r: ReactionRecord) =>
    MR.storedReactionKey(r.reactorPubkey, r.wrapId);
  const deletedKeys = new Set<string>();
  const seenKeys = new Set<string>();
  for (const r of get(removedReactionRowsAtom)) {
    const k = keyOf(r);
    if (k) {
      deletedKeys.add(k);
      seenKeys.add(k);
    }
  }
  const reactions: C.LocalNostrReaction[] = [];
  for (const r of get(reactionRowsAtom)) {
    const k = keyOf(r);
    if (k) seenKeys.add(k);
    const n = MR.toLocalNostrReaction(r);
    if (n) reactions.push(n);
  }
  return { deletedKeys, reactions, seenKeys };
});
export const localReactionsAtom = Ss.keepRead((get) => {
  const stored = get(storedReactionsAtom);
  const parsed: C.LocalNostrReaction[] = [];
  const wraps = new Set<string>();
  const clients = new Set<string>();
  for (const r of stored.reactions) {
    const [w, c] = [C.trimString(r.wrapId), C.trimString(r.clientId)];
    const k = MR.storedReactionKey(r.reactorPubkey, w);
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
  return C.keepUnchangedRows(Ss.selfOf<C.LocalNostrReaction[]>(get), parsed);
});
type ByContact = Readonly<{
  messagesByContactId: ReadonlyMap<string, C.LocalNostrMessage[]>;
  lastMessageByContactId: ReadonlyMap<string, C.LocalNostrMessage>;
  recentMessages: readonly C.LocalNostrMessage[];
}>;
export const messagesByContactAtom = Ss.keepRead((get): ByContact => {
  const prev = Ss.selfOf<ByContact>(get);
  const msgs = get(localMessagesAtom);
  const isShown = get(isShownInChatAtom);
  const byContact = new Map<string, C.LocalNostrMessage[]>();
  const lastBy = new Map<string, C.LocalNostrMessage>();
  for (const m of msgs) {
    const id = C.trimString(m.contactId);
    if (!id) continue;
    pushTo(byContact, id, m);
    if (!IDM.isIdentityChangeMessageContent(m.content) && isShown(m))
      lastBy.set(id, m);
  }
  const recent = msgs.slice(-100).reverse();
  return {
    messagesByContactId: C.keepUnchangedLists(
      prev?.messagesByContactId,
      byContact,
    ),
    lastMessageByContactId: lastBy,
    recentMessages:
      prev && C.sameItems(prev.recentMessages, recent)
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
    MR.dedupeChatMessages(
      get(contactMsgsFam(cid)).filter(get(isShownInChatAtom)),
    ),
  ),
);
const emptyChatAtom = Atom.readable(() => NO_MSGS);
export const chatMessagesAtom = (
  cid: string | null,
): Atom.Atom<C.LocalNostrMessage[]> => {
  const id = C.trimString(cid);
  return id ? chatMsgsFam(id) : emptyChatAtom;
};
export const reactionsByMessageIdAtom = Ss.keepRead((get) => {
  const byMsg = new Map<string, C.LocalNostrReaction[]>();
  for (const r of get(localReactionsAtom)) {
    const id = C.trimString(r.messageId);
    if (id) pushTo(byMsg, id, r);
  }
  return C.keepUnchangedLists(
    Ss.selfOf<ReadonlyMap<string, C.LocalNostrReaction[]>>(get),
    byMsg,
  );
});
export const recommendedRelaysAtom = Ss.lazyStateAtom((get) => {
  const { kv, config } = get(Ss.platformAtom);
  return C.loadRecommendedRelays(kv, config.recommendedRelays);
});
export const nostrRelayUrlsAtom = Ss.lazyStateAtom((get): string[] => {
  const pk = get(Ss.currentPubkeyAtom);
  const { kv, config } = get(Ss.platformAtom);
  const relays = C.makeNostrRelays(config.nostrRelays);
  const cached = pk === null ? null : relays.loadCachedRelayLists(kv, pk);
  return relays.withRecommendedNostrRelays(
    cached?.relayUrls ?? [],
    get(recommendedRelaysAtom),
  );
});
export const newRelayUrlAtom = Ss.keep("");
export const pendingRelayDeleteUrlAtom = Ss.keep<string | null>(null);
export const relayCommandsAtom = ownerCommandsAtom<{
  readonly saveNewRelay: () => void;
  readonly requestDeleteSelectedRelay: () => void;
}>();
