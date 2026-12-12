import * as Ev from "@evolu/common";
import * as D from "@linky-fit/domain";
import * as S from "@linky-fit/linkshu";
import * as L from "@linky-fit/linkstr";
import { Effect, Option, Schema } from "effect";
import { ShardDbError, type RowNotFound } from "../core";
import * as M from "../model";
import { messageContentColumns } from "../model/schema";
import * as B from "./base";

type Eff<A, E = never> = Effect.Effect<A, E>;
type RO<T> = ReadonlyArray<T>;
type Tbl = keyof M.LinkyDbSchema;
type Repo<T extends Tbl> = B.DomainTableRepository<M.LinkyDbSchema[T]>;
type FRepo<T extends Tbl, Rec> = Omit<Repo<T>, "all"> & {
  readonly all: Eff<RO<Rec>>;
};
type DRow<T extends Tbl> = B.DomainRow<M.LinkyDbSchema[T]>;
type DIns<T extends Tbl> = B.DomainWriteRow<M.LinkyDbSchema[T]>;
type DPat<T extends Tbl> = B.DomainPatch<M.LinkyDbSchema[T]>;
type Err = ShardDbError;
type MutErr = ShardDbError | RowNotFound;
type ReqCols<R, K extends keyof R> = R & {
  readonly [C in K]: NonNullable<R[C]>;
};
const dom = B.domainTableRepository;

const filterMap = <A, B>(rows: RO<A>, fn: (a: A) => B | null): B[] =>
  rows.flatMap((r) => {
    const v = fn(r);
    return v === null ? [] : [v];
  });
const hasReq =
  <R, K extends keyof R>(keys: RO<K>) =>
  (r: R): r is ReqCols<R, K> =>
    keys.every((c) => r[c] !== null);
const reqCols =
  <R, K extends keyof R>(keys: RO<K>) =>
  (r: R): ReqCols<R, K> | null =>
    hasReq<R, K>(keys)(r) ? r : null;
const mkFiltered = <Sc extends M.LinkyScope, T extends B.TableOf<Sc>, Rec>(
  store: M.LinkyStore,
  scope: Sc,
  table: T,
  norm: (r: DRow<T>) => Rec | null,
): FRepo<T, Rec> => {
  const t = dom(store, scope, table);
  return { ...t, all: Effect.map(t.all, (rows) => filterMap(rows, norm)) };
};
const newestTombstones = <
  R extends { readonly id: string; readonly isDeleted: number | null },
>(
  copies: RO<R>,
): R[] => {
  const seen = new Set<string>();
  return copies.filter(
    (r) => !seen.has(r.id) && (seen.add(r.id), r.isDeleted === 1),
  );
};

// --- Conversations ---
export type ConversationRecord = DRow<"conversation">;
export type MessageRecord = DRow<"message">;
export type MessageInsert = DIns<"message">;
export type MessagePatch = DPat<"message">;
export type ReactionRecord = DRow<"reaction">;
export type ReactionInsert = DIns<"reaction">;
export type ReactionPatch = DPat<"reaction">;
export interface PeerSeenWindow {
  readonly sinceSec: number | null;
  readonly atSec: number;
}
export interface ConversationsRepository extends Repo<"conversation"> {
  readonly messages: Repo<"message">;
  readonly reactions: Repo<"reaction">;
  readonly ensureDirect: (
    contactId: D.ContactId,
  ) => Eff<ConversationRecord, Err>;
  readonly forContact: (
    contactId: D.ContactId,
  ) => Eff<ConversationRecord | null>;
  readonly messagesIn: (
    conversationId: D.ConversationId,
  ) => Eff<RO<MessageRecord>>;
  readonly visibleSinceSec: Eff<number | null>;
  readonly removedReactions: Eff<RO<ReactionRecord>>;
  readonly markSeen: (
    conversationId: D.ConversationId,
    atSec: number,
  ) => Eff<void, MutErr>;
  readonly setPeerSeen: (
    conversationId: D.ConversationId,
    window: PeerSeenWindow,
  ) => Eff<void, MutErr>;
}

export const makeConversationsRepository = (
  store: M.LinkyStore,
): ConversationsRepository => {
  const convs = dom(store, "messages", "conversation");
  const messages = dom(store, "messages", "message");
  const reactions = dom(store, "messages", "reaction");
  const hiCursors = store.highest("messages", "conversation", "lastSeenAtSec");
  const withHi =
    (hi: ReadonlyMap<string, number>) =>
    (r: ConversationRecord): ConversationRecord => {
      const at = hi.get(r.id) ?? 0;
      return at > (r.lastSeenAtSec ?? 0) ? { ...r, lastSeenAtSec: at } : r;
    };
  const byId = (id: D.ConversationId) =>
    Effect.flatMap(convs.byId(id), (r) =>
      r ? Effect.map(hiCursors, (hi) => withHi(hi)(r)) : Effect.succeed(null),
    );
  const forContact = (cid: D.ContactId) => byId(D.directConversationIdFor(cid));
  const started = new Map<Ev.OwnerId, number>();
  const visibleSinceSec: Eff<number | null> = Effect.gen(function* () {
    const [oldest] = yield* store.visibleShards("messages");
    if (!oldest || oldest.index === 0) return null;
    const known = started.get(oldest.owner.id);
    if (known !== undefined) return known;
    const copies = yield* Effect.all([
      store.copies("messages", "conversation"),
      store.copies("messages", "message"),
      store.copies("messages", "reaction"),
    ]);
    let minIso = "";
    for (const r of copies.flat())
      if (r.ownerId === oldest.owner.id && (!minIso || r.createdAt < minIso))
        minIso = r.createdAt;
    const ms = minIso ? Date.parse(minIso) : NaN;
    const sec = Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
    if (sec !== null && (yield* store.hydrated))
      started.set(oldest.owner.id, sec);
    return sec;
  });

  return {
    ...convs,
    all: Effect.map(Effect.all([convs.all, hiCursors]), ([rows, hi]) =>
      rows.map(withHi(hi)),
    ),
    byId,
    messages,
    reactions,
    forContact,
    visibleSinceSec,
    ensureDirect: (contactId) =>
      Effect.flatMap(forContact(contactId), (ex) =>
        ex
          ? Effect.succeed(ex)
          : Effect.gen(function* () {
              const id = D.directConversationIdFor(contactId);
              const s = yield* visibleSinceSec;
              yield* convs.insert({
                id,
                kind: "direct",
                contactId,
                ...(s === null ? {} : { lastSeenAtSec: s }),
              });
              return (
                (yield* convs.byId(id)) ??
                (yield* Effect.die(new Error("conversation vanished")))
              );
            }),
      ),
    messagesIn: (cid) =>
      Effect.map(messages.all, (rows) =>
        rows.filter((r) => r.conversationId === cid),
      ),
    removedReactions: Effect.map(store.copies("messages", "reaction"), (rows) =>
      newestTombstones(rows).map((r) => B.toDomainRow("reaction", r)),
    ),
    markSeen: (cid, atSec) =>
      !Ev.PositiveInt.is(atSec)
        ? Effect.fail(
            new ShardDbError({
              table: "conversation",
              message: "invalid lastSeenAtSec",
            }),
          )
        : Effect.flatMap(convs.byId(cid), (r) =>
            r && (r.lastSeenAtSec ?? 0) >= atSec
              ? Effect.void
              : convs.update(cid, { lastSeenAtSec: atSec }),
          ),
    setPeerSeen: (cid, { sinceSec, atSec }) =>
      convs.update(cid, { peerSeenSinceSec: sinceSec, peerSeenAtSec: atSec }),
  };
};

// --- Contacts & Identity ---
export type ContactRecord = DRow<"contact">;
export type ContactInsert = DIns<"contact">;
export type ContactPatch = DPat<"contact">;
export interface ContactsRepository extends Repo<"contact"> {
  readonly archive: (id: D.ContactId, atSec: number) => Eff<void, MutErr>;
  readonly unarchive: (id: D.ContactId) => Eff<void, MutErr>;
}
export const makeContactsRepository = (
  store: M.LinkyStore,
): ContactsRepository => {
  const contacts = dom(store, "contacts", "contact");
  const convs = makeConversationsRepository(store);
  return {
    ...contacts,
    archive: (id, atSec) => contacts.update(id, { archivedAtSec: atSec }),
    unarchive: (id) =>
      Effect.gen(function* () {
        const conv = yield* convs.ensureDirect(id);
        if (conv.archivedAtSec !== null)
          yield* convs.update(conv.id, { archivedAtSec: null });
        yield* contacts.update(id, { archivedAtSec: null });
      }),
  };
};

export type NostrIdentityRecord = DRow<"nostrIdentity">;
export type IdentityInput = Omit<DPat<"nostrIdentity">, "nsec"> & {
  readonly nsec: string;
};
export interface IdentityRepository {
  readonly current: Eff<NostrIdentityRecord | null>;
  readonly set: (identity: IdentityInput) => Eff<void, Err>;
  readonly subscribe: (listener: () => void) => () => void;
}
export const makeIdentityRepository = (
  store: M.LinkyStore,
): IdentityRepository => {
  const t = dom(store, "identity", "nostrIdentity");
  const id = D.activeNostrIdentityId;
  return {
    current: Effect.map(
      t.all,
      (rows) =>
        [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ??
        null,
    ),
    set: (identity) =>
      Effect.flatMap(t.byId(id), (ex) =>
        ex === null
          ? t.insert({ id, ...identity })
          : t
              .update(id, identity)
              .pipe(Effect.catchTag("RowNotFound", () => Effect.void)),
      ),
    subscribe: t.subscribe,
  };
};

// --- Settings & Inbox Cursors ---
export interface SettingsRepository {
  readonly get: <K extends M.SettingKey>(
    key: K,
  ) => Eff<M.SettingValues[K] | null>;
  readonly set: <K extends M.SettingKey>(
    key: K,
    value: M.SettingValues[K],
  ) => Eff<void, Err>;
  readonly remove: (key: M.SettingKey) => Eff<void, Err>;
  readonly getRaw: (key: string) => Eff<string | null>;
  readonly setRaw: (key: string, value: string) => Eff<void, Err>;
  readonly removeRaw: (key: string) => Eff<void, Err>;
  readonly subscribe: (listener: () => void) => () => void;
}
export interface InboxCursorsRepository {
  readonly get: (pubkey: L.Pubkey) => Eff<L.UnixSeconds | null>;
  readonly set: (pubkey: L.Pubkey, cursor: L.UnixSeconds) => Eff<void, Err>;
}

const rawSettingId = (key: string): D.SettingId =>
  Ev.createIdFromString<"Setting">(`setting/${key}`);
const readSet = <A, I extends string>(
  t: Repo<"setting">,
  id: D.SettingId,
  s: Schema.Codec<A, I>,
) =>
  Effect.map(t.byId(id), (r) =>
    r?.value == null
      ? null
      : Option.getOrNull(Schema.decodeUnknownOption(s)(r.value)),
  );
const writeRawSet = (
  t: Repo<"setting">,
  id: D.SettingId,
  key: string,
  value: string,
) =>
  Effect.flatMap(t.byId(id), (s) =>
    s?.key === key && s.value === value
      ? Effect.void
      : t.insert({ id, key, value }),
  );
const writeSet = <A, I extends string>(
  t: Repo<"setting">,
  id: D.SettingId,
  key: string,
  s: Schema.Codec<A, I>,
  v: A,
) =>
  Effect.flatMap(
    Effect.try({
      try: () => Schema.encodeSync(s)(v),
      catch: (e) =>
        new ShardDbError({
          table: "setting",
          message: `invalid ${key}: ${e instanceof Error ? e.message : String(e)}`,
        }),
    }),
    (enc) => writeRawSet(t, id, key, enc),
  );
const rmSet = (t: Repo<"setting">, id: D.SettingId) =>
  t.remove(id).pipe(Effect.catchTag("RowNotFound", () => Effect.void));

export const makeSettingsRepository = (
  store: M.LinkyStore,
): SettingsRepository => {
  const t = dom(store, "meta", "setting");
  return {
    get: (k) => readSet(t, M.settingIdFor(k), M.LinkySettings[k]),
    set: (k, v) => writeSet(t, M.settingIdFor(k), k, M.LinkySettings[k], v),
    remove: (k) => rmSet(t, M.settingIdFor(k)),
    getRaw: (k) => Effect.map(t.byId(rawSettingId(k)), (r) => r?.value ?? null),
    setRaw: (k, v) => writeRawSet(t, rawSettingId(k), k, v),
    removeRaw: (k) => rmSet(t, rawSettingId(k)),
    subscribe: t.subscribe,
  };
};
const StoredCursor = Schema.NumberFromString.pipe(
  Schema.decodeTo(L.UnixSeconds),
);
export const makeInboxCursorsRepository = (
  store: M.LinkyStore,
): InboxCursorsRepository => {
  const t = dom(store, "meta", "setting");
  return {
    get: (pk) => readSet(t, M.inboxCursorSettingIdFor(pk), StoredCursor),
    set: (pk, c) =>
      writeSet(
        t,
        M.inboxCursorSettingIdFor(pk),
        `inboxCursor/${pk}`,
        StoredCursor,
        c,
      ),
  };
};

// --- Listings, Marks, Peer Listings ---
export type ListingStoredRow = DRow<"listing">;
export type ListingInsert = DIns<"listing">;
export type ListingPatch = DPat<"listing">;
const listingReq = [
  "amount",
  "createdAtSec",
  "currency",
  "side",
  "title",
  "unit",
] as const;
export type ListingRecord = ReqCols<
  ListingStoredRow,
  (typeof listingReq)[number]
>;
export type ListingsRepository = FRepo<"listing", ListingRecord>;
export const normalizeListing = reqCols<
  ListingStoredRow,
  (typeof listingReq)[number]
>(listingReq);
export const makeListingsRepository = (
  store: M.LinkyStore,
): ListingsRepository =>
  mkFiltered(store, "contacts", "listing", normalizeListing);

export type HiddenListingRecord = DRow<"hiddenListing">;
export type PinnedListingRecord = DRow<"pinnedListing">;
export const listingKey = (author: string, listingId: string): string =>
  `${author}:${listingId}`;
export const listingKeysOf = (
  rows: RO<{
    readonly authorPubkey: string | null;
    readonly listingId: string | null;
  }>,
) =>
  new Set(
    rows.flatMap((r) =>
      r.authorPubkey && r.listingId
        ? [listingKey(r.authorPubkey, r.listingId)]
        : [],
    ),
  );

type MarkToggle = (
  author: L.Pubkey,
  listingId: string,
  active: boolean,
) => Eff<void, MutErr>;
export type HiddenListingsRepository = Repo<"hiddenListing"> & {
  readonly setHidden: MarkToggle;
};
export type PinnedListingsRepository = Repo<"pinnedListing"> & {
  readonly setPinned: MarkToggle;
};
const markToggle =
  <Id extends string>(
    t: {
      readonly byId: (id: Id) => Eff<unknown>;
      readonly insert: (r: {
        readonly id: Id;
        readonly authorPubkey: string;
        readonly listingId: string;
      }) => Eff<void, Err>;
      readonly remove: (id: Id) => Eff<void, MutErr>;
    },
    idFor: (a: L.Pubkey, lid: string) => Id,
  ): MarkToggle =>
  (author, listingId, active) => {
    const id = idFor(author, listingId);
    return Effect.flatMap(t.byId(id), (ex) =>
      (ex !== null) === active
        ? Effect.void
        : active
          ? t.insert({ id, authorPubkey: author, listingId })
          : t.remove(id),
    );
  };
export const makeHiddenListingsRepository = (
  store: M.LinkyStore,
): HiddenListingsRepository => {
  const t = dom(store, "contacts", "hiddenListing");
  return { ...t, setHidden: markToggle(t, M.hiddenListingIdFor) };
};
export const makePinnedListingsRepository = (
  store: M.LinkyStore,
): PinnedListingsRepository => {
  const t = dom(store, "contacts", "pinnedListing");
  return { ...t, setPinned: markToggle(t, M.pinnedListingIdFor) };
};

export type PeerListingsStoredRow = DRow<"peerListings">;
export interface PeerListingsRecord {
  readonly reader: L.Pubkey;
  readonly author: L.Pubkey;
  readonly document: string;
  readonly publishedAtSec: number;
}
export interface PeerListingsRepository extends Repo<"peerListings"> {
  readonly ofReader: (reader: L.Pubkey) => Eff<RO<PeerListingsRecord>>;
  readonly record: (record: PeerListingsRecord) => Eff<boolean, MutErr>;
}
const decPubkey = Schema.decodeUnknownOption(L.Pubkey);
export const normalizePeerListings = (
  r: PeerListingsStoredRow,
): PeerListingsRecord | null => {
  const reader = Option.getOrNull(decPubkey(r.readerPubkey));
  const author = Option.getOrNull(decPubkey(r.authorPubkey));
  return reader && author && r.document !== null && r.publishedAtSec !== null
    ? { reader, author, document: r.document, publishedAtSec: r.publishedAtSec }
    : null;
};
export const makePeerListingsRepository = (
  store: M.LinkyStore,
): PeerListingsRepository => {
  const t = dom(store, "peerListings", "peerListings");
  return {
    ...t,
    ofReader: (reader) =>
      Effect.map(t.all, (rows) =>
        filterMap(rows, normalizePeerListings).filter(
          (r) => r.reader === reader,
        ),
      ),
    record: ({ reader, author, document, publishedAtSec }) => {
      const id = M.peerListingsIdFor(reader, author);
      return Effect.flatMap(t.byId(id), (s) =>
        !s
          ? Effect.as(
              t.insert({
                id,
                readerPubkey: reader,
                authorPubkey: author,
                document,
                publishedAtSec,
              }),
              true,
            )
          : s.publishedAtSec !== null && s.publishedAtSec >= publishedAtSec
            ? Effect.succeed(false)
            : Effect.as(
                t.update(
                  id,
                  s.document === document
                    ? { publishedAtSec }
                    : { document, publishedAtSec },
                ),
                true,
              ),
      );
    },
  };
};

// --- Onchain Transfers ---
export type OnchainTransferStoredRow = DRow<"onchainTransfer">;
export type OnchainTransferInsert = DIns<"onchainTransfer">;
export type OnchainTransferPatch = DPat<"onchainTransfer">;
const onchainReq = [
  "createdAtSec",
  "role",
  "peerPubkey",
  "direction",
  "amount",
  "feeBasisPoints",
] as const;
export type OnchainTransferRecord = ReqCols<
  OnchainTransferStoredRow,
  (typeof onchainReq)[number]
>;
export type OnchainTransfersRepository = FRepo<
  "onchainTransfer",
  OnchainTransferRecord
>;
export const makeOnchainTransfersRepository = (
  store: M.LinkyStore,
): OnchainTransfersRepository =>
  mkFiltered(
    store,
    "onchain",
    "onchainTransfer",
    reqCols<OnchainTransferStoredRow, (typeof onchainReq)[number]>(onchainReq),
  );
export type OnchainTransferMessageRecord = DRow<"onchainTransferMessage">;
export type OnchainTransferMessageInsert = DIns<"onchainTransferMessage">;
export type OnchainTransferMessagesRepository = Repo<"onchainTransferMessage">;
export const makeOnchainTransferMessagesRepository = (
  store: M.LinkyStore,
): OnchainTransferMessagesRepository =>
  dom(store, "onchain", "onchainTransferMessage");

// --- Recurring Payments ---
export type RecurringPaymentStoredRow = DRow<"recurringPayment">;
export type RecurringPaymentInsert = DIns<"recurringPayment">;
export type RecurringPaymentPatch = DPat<"recurringPayment">;
const recurringReq = [
  "amount",
  "anchorAtSec",
  "contactId",
  "createdAtSec",
  "intervalCount",
  "intervalUnit",
  "mintUrl",
  "progress",
  "rail",
  "unit",
] as const;
export type RecurringPaymentRecord = ReqCols<
  RecurringPaymentStoredRow,
  (typeof recurringReq)[number]
>;
export type RecurringPaymentsRepository = FRepo<
  "recurringPayment",
  RecurringPaymentRecord
> & { readonly deleted: Eff<RO<RecurringPaymentRecord>> };
export const normalizeRecurringPayment = reqCols<
  RecurringPaymentStoredRow,
  (typeof recurringReq)[number]
>(recurringReq);
export const makeRecurringPaymentsRepository = (
  store: M.LinkyStore,
): RecurringPaymentsRepository => ({
  ...mkFiltered(
    store,
    "contacts",
    "recurringPayment",
    normalizeRecurringPayment,
  ),
  deleted: Effect.map(store.copies("contacts", "recurringPayment"), (copies) =>
    filterMap(
      newestTombstones(copies).map((r) => B.toDomainRow("recurringPayment", r)),
      normalizeRecurringPayment,
    ),
  ),
});

// --- Unknown Senders ---
export type UnknownSenderMessageRecord = DRow<"unknownSenderMessage">;
export type UnknownSenderMessageInsert = DIns<"unknownSenderMessage">;
export interface UnknownSendersRepository extends Repo<"unknownSenderMessage"> {
  readonly moveToContact: (
    peerPubkey: L.Pubkey,
    contactId: D.ContactId,
  ) => Eff<number, Err>;
  readonly removeSender: (peerPubkey: L.Pubkey) => Eff<number, Err>;
}
type ContentCol = keyof typeof messageContentColumns;
const contentKeys = Object.keys(messageContentColumns).filter(
  (c): c is ContentCol => c in messageContentColumns,
);
const toMsgRow = (
  r: UnknownSenderMessageRecord,
  conversationId: D.ConversationId,
): DIns<"message"> | null => {
  if (
    r.direction === null ||
    r.content === null ||
    r.wrapId === null ||
    r.createdAtSec === null
  )
    return null;
  const f: { -readonly [K in ContentCol]?: UnknownSenderMessageRecord[K] } = {};
  contentKeys.forEach(<K extends ContentCol>(c: K) => {
    if (r[c] !== null) f[c] = r[c];
  });
  return {
    ...f,
    id: r.id,
    conversationId,
    direction: r.direction,
    content: r.content,
    wrapId: r.wrapId,
    createdAtSec: r.createdAtSec,
  };
};
export const makeUnknownSendersRepository = (
  store: M.LinkyStore,
): UnknownSendersRepository => {
  const msgs = dom(store, "unknownSenders", "unknownSenderMessage");
  const convs = makeConversationsRepository(store);
  const from = (pk: L.Pubkey) =>
    Effect.map(msgs.all, (rows) =>
      rows.filter((r) => r.peerPubkey === String(pk)),
    );
  const rmQ = (r: UnknownSenderMessageRecord) =>
    msgs.remove(r.id).pipe(Effect.catchTag("RowNotFound", () => Effect.void));
  return {
    ...msgs,
    moveToContact: (pk, cid) =>
      Effect.gen(function* () {
        const rows = yield* from(pk);
        if (!rows.length) return 0;
        const { id: convId } = yield* convs.ensureDirect(cid);
        let moved = 0;
        for (const r of rows) {
          const m = toMsgRow(r, convId);
          if (!m) continue;
          yield* convs.messages.insertIfAbsent(m);
          yield* rmQ(r);
          moved += 1;
        }
        return moved;
      }),
    removeSender: (pk) =>
      Effect.flatMap(from(pk), (rows) =>
        Effect.as(Effect.forEach(rows, rmQ, { discard: true }), rows.length),
      ),
  };
};

// --- Transactions ---
export type TransactionDirection = "in" | "out";
export type TransactionStatus = "declined" | "error" | "ok" | "pending";
export type TransactionCategory = "cashu" | "contacts" | "lightning";
export type TransactionStoredRow = DRow<"transaction">;
export type TransactionInsert = DIns<"transaction">;
export type TransactionPatch = DPat<"transaction">;
export interface TransactionRecord extends Omit<
  TransactionStoredRow,
  "createdAtSec" | "direction" | "status"
> {
  readonly createdAtSec: number;
  readonly direction: TransactionDirection;
  readonly status: TransactionStatus;
  readonly category: TransactionCategory;
}
export type TransactionsRepository = FRepo<"transaction", TransactionRecord>;
const txId = (k: string): D.TransactionId =>
  Ev.createIdFromString<"Transaction">(`transaction/${k}`);
export const transactionIdForOperation = (
  opId: S.OperationId | D.CashuOperationId,
): D.TransactionId => txId(`operation/${opId}`);
export const transactionIdForQuote = (
  kind: "melt" | "topup",
  mint: S.MintUrl,
  quoteId: S.QuoteId,
): D.TransactionId =>
  transactionIdForOperation(
    D.cashuOperationIdFor(
      S.operationKeyOf({ kind, mint, quoteId, tokenText: null }),
    ),
  );
export const transactionIdForRequest = (id: string): D.TransactionId =>
  txId(`request/${id}`);
export const transactionIdForRestore = (
  proofIds: RO<S.ProofId>,
): D.TransactionId => txId(`restore/${[...proofIds].sort().join(",")}`);
export const deriveTransactionCategory = (
  m: string | null,
): TransactionCategory =>
  m === "cashu_chat"
    ? "contacts"
    : m === "lightning_address" || m === "lightning_invoice"
      ? "lightning"
      : "cashu";
export const normalizeTransaction = (
  r: TransactionStoredRow,
): TransactionRecord | null => {
  const dir: TransactionDirection | null =
    r.direction === "in" || r.direction === "out" ? r.direction : null;
  const st: TransactionStatus | null =
    r.status === "declined" ||
    r.status === "error" ||
    r.status === "ok" ||
    r.status === "pending"
      ? r.status
      : null;
  return r.createdAtSec === null || !dir || !st
    ? null
    : {
        ...r,
        createdAtSec: r.createdAtSec,
        direction: dir,
        status: st,
        category: deriveTransactionCategory(r.method),
      };
};
export const makeTransactionsRepository = (
  store: M.LinkyStore,
): TransactionsRepository =>
  mkFiltered(store, "transactions", "transaction", normalizeTransaction);
