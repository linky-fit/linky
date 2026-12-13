import * as Ev from "@evolu/common";
import * as D from "@linky-fit/domain";
import * as S from "@linky-fit/linkshu";
import * as L from "@linky-fit/linkstr";
import { Clock, Effect as E, Layer, Option, Schema } from "effect";
import * as C from "../core";
import { oldestPerValue } from "../core/db";
import * as M from "../model";

type Eff<A, Err = never> = E.Effect<A, Err>;
type RO<T> = ReadonlyArray<T>;
type Tbl = M.LinkyTable;
type RowOf<T extends Tbl> = M.LinkyDbSchema[T];
type Err = C.ShardDbError;
type MutErr = C.ShardDbError | C.RowNotFound;
type Store = M.LinkyStore;
export type TableOf<Scope extends M.LinkyScope> =
  M.LinkyScopes[Scope]["tables"][number];
type BaseRepo<IdT, Out, In, P> = {
  readonly all: Eff<RO<Out>>;
  readonly byId: (id: IdT) => Eff<Out | null>;
  readonly insert: (row: In) => Eff<void, Err>;
  readonly insertIfAbsent: (row: In) => Eff<boolean, Err>;
  readonly removeIfAbsent: (row: { readonly id: IdT } & P) => Eff<boolean, Err>;
  readonly update: (id: IdT, patch: P) => Eff<void, MutErr>;
  readonly remove: (id: IdT) => Eff<void, MutErr>;
  readonly maybeRotate: Eff<void>;
  readonly subscribe: (listener: () => void) => () => void;
};
export type TableRepository<Col extends C.Columns> = BaseRepo<
  Col["id"],
  C.Row<Col>,
  C.WriteRow<Col>,
  C.Patch<Col>
>;
export type DomainValue<V> = V extends null
  ? null
  : V extends Ev.Id
    ? V
    : V extends Ev.SqliteBoolean
      ? boolean
      : V extends string
        ? string
        : V extends number
          ? number
          : V;
export type RecordMeta = {
  readonly ownerId: Ev.OwnerId;
  readonly createdAt: string;
  readonly updatedAt: string;
};
type NullableKeys<Col> = {
  [K in keyof Col]: null extends Col[K] ? K : never;
}[keyof Col];
export type DomainRow<Col extends C.Columns> = { readonly id: Col["id"] } & {
  readonly [K in Exclude<keyof Col, "id">]: DomainValue<Col[K]> | null;
} & RecordMeta;
export type DomainWriteRow<Col extends C.Columns> = {
  readonly id: Col["id"];
} & {
  readonly [K in Exclude<keyof Col, NullableKeys<Col> | "id">]: DomainValue<
    Col[K]
  >;
} & { readonly [K in NullableKeys<Col>]?: DomainValue<Col[K]> | undefined };
export type DomainPatch<Col extends C.Columns> = {
  readonly [K in Exclude<keyof Col, "id">]?: DomainValue<Col[K]> | undefined;
};
export type DomainTableRepository<Col extends C.Columns> = BaseRepo<
  Col["id"],
  DomainRow<Col>,
  DomainWriteRow<Col>,
  DomainPatch<Col>
>;
type Repo<T extends Tbl> = DomainTableRepository<RowOf<T>>;
type FRepo<T extends Tbl, Rec> = Omit<Repo<T>, "all"> & {
  readonly all: Eff<RO<Rec>>;
};
type DRow<T extends Tbl> = DomainRow<RowOf<T>>;
type DIns<T extends Tbl> = DomainWriteRow<RowOf<T>>;
type DPat<T extends Tbl> = DomainPatch<RowOf<T>>;
type Words<S extends string> = S extends `${infer H} ${infer T}`
  ? H | Words<T>
  : S;
type ReqCols<R, K extends keyof R> = R & {
  readonly [X in K]: NonNullable<R[X]>;
};

const dbErr = (table: string, message: string) =>
  E.fail(new C.ShardDbError({ table, message }));
const filterMap = <A, B>(xs: RO<A>, fn: (a: A) => B | null): B[] =>
  xs.flatMap((x) => {
    const v = fn(x);
    return v === null ? [] : [v];
  });
const noNotFound = <A, E0>(e: Eff<A, E0 | C.RowNotFound>): Eff<A | void, E0> =>
  e.pipe(E.catchTag("RowNotFound", () => E.void));

export const tableRepository = <Sc extends M.LinkyScope, T extends TableOf<Sc>>(
  store: Store,
  scope: Sc,
  table: T,
): TableRepository<RowOf<T>> => {
  const maybeRotate = store.maybeRotate(scope).pipe(
    E.catchTag("UnknownScope", (e) => E.die(e)),
    E.catchTag("ShardDbError", (e) =>
      E.logWarning(`shard rotation of ${scope} failed`, e),
    ),
    E.forkDetach({ startImmediately: true }),
    E.asVoid,
  );
  const after = <E0>(w: Eff<void, E0>) => E.andThen(w, maybeRotate);
  const ifAbsent = (id: RowOf<T>["id"], w: Eff<void, Err>) =>
    E.flatMap(store.copiesOf(scope, table, id), (c) =>
      c.length ? E.succeed(false) : E.as(after(w), true),
    );
  const live = ([n]: RO<C.Row<RowOf<T>>>) =>
    !n || n.isDeleted === 1 ? null : n;
  return {
    all: store.rows(scope, table),
    byId: (id) => E.map(store.copiesOf(scope, table, id), live),
    insert: (row) => after(store.insert(scope, table, row, { revive: true })),
    insertIfAbsent: (row) => ifAbsent(row.id, store.insert(scope, table, row)),
    removeIfAbsent: (r) => ifAbsent(r.id, store.insertRemoved(scope, table, r)),
    update: (id, patch) => after(store.update(scope, table, id, patch)),
    remove: (id) => after(store.remove(scope, table, id)),
    maybeRotate,
    subscribe: (fn) => store.subscribeTable(scope, table, fn),
  };
};

const BOOL_COLS: Partial<Record<Tbl, string>> = {
  contact: "nameSetByUser lnAddressSetByUser",
  listing: "priceByAgreement",
  cashuOperation: "locked",
  onchainTransfer: "refundToSender isTest",
};
const isBool = (t: Tbl, c: string) =>
  BOOL_COLS[t]?.split(" ").includes(c) ?? false;
const toBoolWire = (v: unknown) =>
  v === null
    ? null
    : typeof v === "boolean"
      ? Ev.booleanToSqliteBoolean(v)
      : undefined;
const fromBool = (v: unknown) => (v === null ? null : v === Ev.sqliteTrue);

function toDomainRow<T extends Tbl>(t: T, row: C.Row<RowOf<T>>): DRow<T>;
function toDomainRow(t: Tbl, row: C.Row<C.Columns>): DomainRow<C.Columns> {
  const { id, ownerId, createdAt, updatedAt } = row;
  const out: Record<string, unknown> & RecordMeta & { id: string } = {
    id,
    ownerId,
    createdAt,
    updatedAt,
  };
  for (const c of M.linkyTableColumns[t])
    if (c !== "id") out[c] = isBool(t, c) ? fromBool(row[c]) : row[c];
  return out;
}
const okVal = (s: Ev.StandardSchemaV1, v: unknown) => {
  const r = s["~standard"].validate(v);
  return r instanceof Promise || r.issues !== undefined ? null : r;
};
const encodeCols = (
  table: Tbl,
  input: Readonly<Record<string, unknown>>,
  insert: boolean,
): Eff<Record<string, unknown>, Err> => {
  const cols: Readonly<Record<string, Ev.StandardSchemaV1>> =
    M.LinkySchema[table];
  const out: Record<string, unknown> = {};
  for (const [c, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    const type = cols[c];
    if (!type) return dbErr(table, `unknown column ${c}`);
    const wire = isBool(table, c) ? toBoolWire(raw) : raw;
    const res = wire === undefined ? null : okVal(type, wire);
    if (!res) return dbErr(table, `invalid ${c}`);
    out[c] = res.value;
  }
  if (insert)
    for (const [c, type] of Object.entries(cols))
      if (!(c in out) && !okVal(type, null))
        return dbErr(table, `missing ${c}`);
  return E.succeed(out);
};
function enc<T extends Tbl>(
  t: T,
  i: DIns<T>,
  ins: true,
): Eff<C.WriteRow<RowOf<T>>, Err>;
function enc<T extends Tbl>(
  t: T,
  i: DPat<T>,
  ins: false,
): Eff<C.Patch<RowOf<T>>, Err>;
function enc(t: Tbl, i: Readonly<Record<string, unknown>>, ins: boolean) {
  const eff = encodeCols(t, i, ins);
  return ins ? E.map(eff, (out) => ({ id: i.id, ...out })) : eff;
}
export const domainTableRepository = <
  Sc extends M.LinkyScope,
  T extends TableOf<Sc>,
>(
  store: Store,
  scope: Sc,
  table: T,
): Repo<T> => {
  const raw = tableRepository(store, scope, table);
  const dec = (r: C.Row<RowOf<T>>) => toDomainRow(table, r);
  return {
    all: E.map(raw.all, (rs) => rs.map(dec)),
    byId: (id) => E.map(raw.byId(id), (r) => (r ? dec(r) : null)),
    insert: (r) => E.flatMap(enc(table, r, true), raw.insert),
    insertIfAbsent: (r) => E.flatMap(enc(table, r, true), raw.insertIfAbsent),
    removeIfAbsent: (r) =>
      E.flatMap(enc(table, r, false), (p) =>
        raw.removeIfAbsent({ ...p, id: r.id }),
      ),
    update: (id, p) =>
      E.flatMap(enc(table, p, false), (e) => raw.update(id, e)),
    remove: raw.remove,
    maybeRotate: raw.maybeRotate,
    subscribe: raw.subscribe,
  };
};
const dom = domainTableRepository;
const reqCols =
  <R extends object>() =>
  <const K extends string>(ks: K) => {
    const cs = ks.split(" ");
    const ok = (r: R): r is ReqCols<R, Words<K> & keyof R> =>
      cs.every((c) => Reflect.get(r, c) !== null);
    return (r: R): ReqCols<R, Words<K> & keyof R> | null => (ok(r) ? r : null);
  };
const mkFiltered = <Sc extends M.LinkyScope, T extends TableOf<Sc>, Rec>(
  store: Store,
  scope: Sc,
  table: T,
  norm: (r: DRow<T>) => Rec | null,
): FRepo<T, Rec> => {
  const t = dom(store, scope, table);
  return { ...t, all: E.map(t.all, (rs) => filterMap(rs, norm)) };
};
const tombstonesOf = <Sc extends M.LinkyScope, T extends TableOf<Sc>>(
  store: Store,
  scope: Sc,
  table: T,
) =>
  E.map(store.copies(scope, table), (rs) => {
    const seen = new Set<string>();
    const dead = rs.filter(
      (r) => !seen.has(r.id) && (seen.add(r.id), r.isDeleted === 1),
    );
    return dead.map((r) => toDomainRow(table, r));
  });

// --- Conversations ---
export type ConversationRecord = DRow<"conversation">;
export type MessageRecord = DRow<"message">;
export type MessageInsert = DIns<"message">;
export type MessagePatch = DPat<"message">;
export type ReactionRecord = DRow<"reaction">;
export type ReactionInsert = DIns<"reaction">;
export type ReactionPatch = DPat<"reaction">;
export type PeerSeenWindow = {
  readonly sinceSec: number | null;
  readonly atSec: number;
};
export interface ConversationsRepository extends Repo<"conversation"> {
  readonly messages: Repo<"message">;
  readonly reactions: Repo<"reaction">;
  readonly ensureDirect: (id: D.ContactId) => Eff<ConversationRecord, Err>;
  readonly forContact: (id: D.ContactId) => Eff<ConversationRecord | null>;
  readonly messagesIn: (id: D.ConversationId) => Eff<RO<MessageRecord>>;
  readonly visibleSinceSec: Eff<number | null>;
  readonly removedReactions: Eff<RO<ReactionRecord>>;
  readonly markSeen: (id: D.ConversationId, atSec: number) => Eff<void, MutErr>;
  readonly setPeerSeen: (
    id: D.ConversationId,
    w: PeerSeenWindow,
  ) => Eff<void, MutErr>;
}
export const makeConversationsRepository = (
  store: Store,
): ConversationsRepository => {
  const convs = dom(store, "messages", "conversation");
  const messages = dom(store, "messages", "message");
  const reactions = dom(store, "messages", "reaction");
  const hiCursors = store.highest("messages", "conversation", "lastSeenAtSec");
  const withHi = (hi: ReadonlyMap<string, number>, r: ConversationRecord) => {
    const at = hi.get(r.id) ?? 0;
    return at > (r.lastSeenAtSec ?? 0) ? { ...r, lastSeenAtSec: at } : r;
  };
  const byId = (id: D.ConversationId) =>
    E.flatMap(convs.byId(id), (r) =>
      r ? E.map(hiCursors, (hi) => withHi(hi, r)) : E.succeed(null),
    );
  const forContact = (cid: D.ContactId) => byId(D.directConversationIdFor(cid));
  const started = new Map<Ev.OwnerId, number>();
  const visibleSinceSec: Eff<number | null> = E.gen(function* () {
    const [oldest] = yield* store.visibleShards("messages");
    if (!oldest || oldest.index === 0) return null;
    const known = started.get(oldest.owner.id);
    if (known !== undefined) return known;
    const tbls = M.linkyScopes.messages.tables;
    const copies = yield* E.forEach(tbls, (t) => store.copies("messages", t));
    const minIso = copies
      .flat()
      .filter((r) => r.ownerId === oldest.owner.id)
      .map((r) => r.createdAt)
      .sort()[0];
    const ms = minIso ? Date.parse(minIso) : NaN;
    const sec = Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
    if (sec !== null && (yield* store.hydrated))
      started.set(oldest.owner.id, sec);
    return sec;
  });
  return {
    ...convs,
    all: E.map(E.all([convs.all, hiCursors]), ([rs, hi]) =>
      rs.map((r) => withHi(hi, r)),
    ),
    byId,
    messages,
    reactions,
    forContact,
    visibleSinceSec,
    ensureDirect: (contactId) =>
      E.gen(function* () {
        const ex = yield* forContact(contactId);
        if (ex) return ex;
        const id = D.directConversationIdFor(contactId);
        const s = yield* visibleSinceSec;
        const row = {
          id,
          kind: "direct",
          contactId,
          ...(s !== null && { lastSeenAtSec: s }),
        };
        yield* convs.insert(row);
        return (
          (yield* convs.byId(id)) ??
          (yield* E.die(new Error("conversation vanished")))
        );
      }),
    messagesIn: (cid) =>
      E.map(messages.all, (rs) => rs.filter((r) => r.conversationId === cid)),
    removedReactions: tombstonesOf(store, "messages", "reaction"),
    markSeen: (cid, atSec) => {
      if (!Ev.PositiveInt.is(atSec))
        return dbErr("conversation", "invalid lastSeenAtSec");
      return E.flatMap(convs.byId(cid), (r) =>
        r && (r.lastSeenAtSec ?? 0) >= atSec
          ? E.void
          : convs.update(cid, { lastSeenAtSec: atSec }),
      );
    },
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
export const makeContactsRepository = (store: Store): ContactsRepository => {
  const contacts = dom(store, "contacts", "contact");
  const convs = makeConversationsRepository(store);
  return {
    ...contacts,
    archive: (id, atSec) => contacts.update(id, { archivedAtSec: atSec }),
    unarchive: (id) =>
      E.gen(function* () {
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
export type IdentityRepository = {
  readonly current: Eff<NostrIdentityRecord | null>;
  readonly set: (identity: IdentityInput) => Eff<void, Err>;
  readonly subscribe: (listener: () => void) => () => void;
};
export const makeIdentityRepository = (store: Store): IdentityRepository => {
  const t = dom(store, "identity", "nostrIdentity");
  const id = D.activeNostrIdentityId;
  const newest = (rs: RO<NostrIdentityRecord>) =>
    [...rs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
  return {
    current: E.map(t.all, newest),
    set: (input) =>
      E.flatMap(t.byId(id), (ex) =>
        ex ? noNotFound(t.update(id, input)) : t.insert({ id, ...input }),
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
export type InboxCursorsRepository = {
  readonly get: (pubkey: L.Pubkey) => Eff<L.UnixSeconds | null>;
  readonly set: (pubkey: L.Pubkey, cursor: L.UnixSeconds) => Eff<void, Err>;
};
const rawSetId = (k: string): D.SettingId =>
  Ev.createIdFromString<"Setting">(`setting/${k}`);
const settingOps = (store: Store) => {
  const t = dom(store, "meta", "setting");
  const writeRaw = (id: D.SettingId, key: string, value: string) =>
    E.flatMap(t.byId(id), (s) =>
      s?.key === key && s.value === value
        ? E.void
        : t.insert({ id, key, value }),
    );
  const read = <A, I extends string>(id: D.SettingId, s: Schema.Codec<A, I>) =>
    E.map(t.byId(id), (r) =>
      r?.value == null
        ? null
        : Option.getOrNull(Schema.decodeUnknownOption(s)(r.value)),
    );
  const write = <A, I extends string>(
    id: D.SettingId,
    key: string,
    s: Schema.Codec<A, I>,
    v: A,
  ) => {
    const encS = E.try({
      try: () => Schema.encodeSync(s)(v),
      catch: (e) => {
        const msg = `invalid ${key}: ${e instanceof Error ? e.message : String(e)}`;
        return new C.ShardDbError({ table: "setting", message: msg });
      },
    });
    return E.flatMap(encS, (val) => writeRaw(id, key, val));
  };
  return { t, read, write, writeRaw };
};
export const makeSettingsRepository = (store: Store): SettingsRepository => {
  const { t, read, write, writeRaw } = settingOps(store);
  return {
    get: (k) => read(M.settingIdFor(k), M.LinkySettings[k]),
    set: (k, v) => write(M.settingIdFor(k), k, M.LinkySettings[k], v),
    remove: (k) => noNotFound(t.remove(M.settingIdFor(k))),
    getRaw: (k) => E.map(t.byId(rawSetId(k)), (r) => r?.value ?? null),
    setRaw: (k, v) => writeRaw(rawSetId(k), k, v),
    removeRaw: (k) => noNotFound(t.remove(rawSetId(k))),
    subscribe: t.subscribe,
  };
};
const StoredCursor = Schema.NumberFromString.pipe(
  Schema.decodeTo(L.UnixSeconds),
);
export const makeInboxCursorsRepository = (
  store: Store,
): InboxCursorsRepository => {
  const { read, write } = settingOps(store);
  const idOf = M.inboxCursorSettingIdFor;
  return {
    get: (pk) => read(idOf(pk), StoredCursor),
    set: (pk, c) => write(idOf(pk), `inboxCursor/${pk}`, StoredCursor, c),
  };
};

// --- Listings, Marks, Peer Listings ---
export type ListingStoredRow = DRow<"listing">;
export type ListingInsert = DIns<"listing">;
export type ListingPatch = DPat<"listing">;
export const normalizeListing = reqCols<ListingStoredRow>()(
  "amount createdAtSec currency side title unit",
);
export type ListingRecord = NonNullable<ReturnType<typeof normalizeListing>>;
export type ListingsRepository = FRepo<"listing", ListingRecord>;
export const makeListingsRepository = (s: Store): ListingsRepository =>
  mkFiltered(s, "contacts", "listing", normalizeListing);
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
    filterMap(rows, (r) =>
      r.authorPubkey && r.listingId
        ? listingKey(r.authorPubkey, r.listingId)
        : null,
    ),
  );
type MarkToggle = (a: L.Pubkey, lid: string, on: boolean) => Eff<void, MutErr>;
export type HiddenListingsRepository = Repo<"hiddenListing"> & {
  readonly setHidden: MarkToggle;
};
export type PinnedListingsRepository = Repo<"pinnedListing"> & {
  readonly setPinned: MarkToggle;
};
type MarkRow<Id> = {
  readonly id: Id;
  readonly authorPubkey: string;
  readonly listingId: string;
};
const markToggle =
  <Id extends string>(
    t: Pick<
      BaseRepo<Id, unknown, MarkRow<Id>, unknown>,
      "byId" | "insert" | "remove"
    >,
    idFor: (a: L.Pubkey, lid: string) => Id,
  ): MarkToggle =>
  (author, listingId, on) => {
    const id = idFor(author, listingId);
    return E.flatMap(t.byId(id), (ex) => {
      if ((ex !== null) === on) return E.void;
      return on
        ? t.insert({ id, authorPubkey: author, listingId })
        : t.remove(id);
    });
  };
export const makeHiddenListingsRepository = (
  s: Store,
): HiddenListingsRepository => {
  const t = dom(s, "contacts", "hiddenListing");
  return { ...t, setHidden: markToggle(t, M.hiddenListingIdFor) };
};
export const makePinnedListingsRepository = (
  s: Store,
): PinnedListingsRepository => {
  const t = dom(s, "contacts", "pinnedListing");
  return { ...t, setPinned: markToggle(t, M.pinnedListingIdFor) };
};
export type PeerListingsStoredRow = DRow<"peerListings">;
export type PeerListingsRecord = {
  readonly reader: L.Pubkey;
  readonly author: L.Pubkey;
  readonly document: string;
  readonly publishedAtSec: number;
};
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
  const { document, publishedAtSec } = r;
  return reader && author && document !== null && publishedAtSec !== null
    ? { reader, author, document, publishedAtSec }
    : null;
};
export const makePeerListingsRepository = (
  store: Store,
): PeerListingsRepository => {
  const t = dom(store, "peerListings", "peerListings");
  return {
    ...t,
    ofReader: (reader) =>
      E.map(t.all, (rs) =>
        filterMap(rs, normalizePeerListings).filter((r) => r.reader === reader),
      ),
    record: ({ reader, author, document, publishedAtSec }) =>
      E.gen(function* () {
        const id = M.peerListingsIdFor(reader, author);
        const s = yield* t.byId(id);
        if (!s) {
          const row = {
            id,
            readerPubkey: reader,
            authorPubkey: author,
            document,
            publishedAtSec,
          };
          yield* t.insert(row);
          return true;
        }
        if (s.publishedAtSec !== null && s.publishedAtSec >= publishedAtSec)
          return false;
        const p =
          s.document === document
            ? { publishedAtSec }
            : { document, publishedAtSec };
        yield* t.update(id, p);
        return true;
      }),
  };
};

// --- Onchain Transfers & Recurring Payments ---
export type OnchainTransferStoredRow = DRow<"onchainTransfer">;
export type OnchainTransferInsert = DIns<"onchainTransfer">;
export type OnchainTransferPatch = DPat<"onchainTransfer">;
const normOnchain = reqCols<OnchainTransferStoredRow>()(
  "createdAtSec role peerPubkey direction amount feeBasisPoints",
);
export type OnchainTransferRecord = NonNullable<ReturnType<typeof normOnchain>>;
export type OnchainTransfersRepository = FRepo<
  "onchainTransfer",
  OnchainTransferRecord
>;
export const makeOnchainTransfersRepository = (
  s: Store,
): OnchainTransfersRepository =>
  mkFiltered(s, "onchain", "onchainTransfer", normOnchain);
export type OnchainTransferMessageRecord = DRow<"onchainTransferMessage">;
export type OnchainTransferMessageInsert = DIns<"onchainTransferMessage">;
export type OnchainTransferMessagesRepository = Repo<"onchainTransferMessage">;
export const makeOnchainTransferMessagesRepository = (
  s: Store,
): OnchainTransferMessagesRepository =>
  dom(s, "onchain", "onchainTransferMessage");

export type RecurringPaymentStoredRow = DRow<"recurringPayment">;
export type RecurringPaymentInsert = DIns<"recurringPayment">;
export type RecurringPaymentPatch = DPat<"recurringPayment">;
export const normalizeRecurringPayment = reqCols<RecurringPaymentStoredRow>()(
  "amount anchorAtSec contactId createdAtSec intervalCount intervalUnit mintUrl progress rail unit",
);
export type RecurringPaymentRecord = NonNullable<
  ReturnType<typeof normalizeRecurringPayment>
>;
export type RecurringPaymentsRepository = FRepo<
  "recurringPayment",
  RecurringPaymentRecord
> & {
  readonly deleted: Eff<RO<RecurringPaymentRecord>>;
};
export const makeRecurringPaymentsRepository = (
  s: Store,
): RecurringPaymentsRepository => {
  const norm = normalizeRecurringPayment;
  return {
    ...mkFiltered(s, "contacts", "recurringPayment", norm),
    deleted: E.map(tombstonesOf(s, "contacts", "recurringPayment"), (rs) =>
      filterMap(rs, norm),
    ),
  };
};

// --- Unknown Senders ---
export type UnknownSenderMessageRecord = DRow<"unknownSenderMessage">;
export type UnknownSenderMessageInsert = DIns<"unknownSenderMessage">;
export interface UnknownSendersRepository extends Repo<"unknownSenderMessage"> {
  readonly moveToContact: (pk: L.Pubkey, cid: D.ContactId) => Eff<number, Err>;
  readonly removeSender: (pk: L.Pubkey) => Eff<number, Err>;
}
type ContentCol = keyof typeof M.messageContentColumns;
const contentKeys = Object.keys(M.messageContentColumns).filter(
  (c): c is ContentCol => c in M.messageContentColumns,
);
const toMsgRow = (
  r: UnknownSenderMessageRecord,
  conversationId: D.ConversationId,
): DIns<"message"> | null => {
  const { direction, content, wrapId, createdAtSec } = r;
  if (!direction || !content || !wrapId || createdAtSec === null) return null;
  const f: { -readonly [K in ContentCol]?: UnknownSenderMessageRecord[K] } = {};
  contentKeys.forEach(<K extends ContentCol>(c: K) => {
    if (r[c] !== null) f[c] = r[c];
  });
  return {
    ...f,
    id: r.id,
    conversationId,
    direction,
    content,
    wrapId,
    createdAtSec,
  };
};
export const makeUnknownSendersRepository = (
  store: Store,
): UnknownSendersRepository => {
  const msgs = dom(store, "unknownSenders", "unknownSenderMessage");
  const convs = makeConversationsRepository(store);
  const from = (pk: L.Pubkey) =>
    E.map(msgs.all, (rs) => rs.filter((r) => r.peerPubkey === String(pk)));
  const rmQ = (r: UnknownSenderMessageRecord) => noNotFound(msgs.remove(r.id));
  return {
    ...msgs,
    moveToContact: (pk, cid) =>
      E.gen(function* () {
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
      E.flatMap(from(pk), (rs) =>
        E.as(E.forEach(rs, rmQ, { discard: true }), rs.length),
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
): D.TransactionId => {
  const key = S.operationKeyOf({ kind, mint, quoteId, tokenText: null });
  return transactionIdForOperation(D.cashuOperationIdFor(key));
};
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
const isDir = (v: string | null): v is TransactionDirection =>
  v === "in" || v === "out";
const isStatus = (v: string | null): v is TransactionStatus =>
  v === "declined" || v === "error" || v === "ok" || v === "pending";
export const normalizeTransaction = (
  r: TransactionStoredRow,
): TransactionRecord | null => {
  const { createdAtSec, direction, status, method } = r;
  if (createdAtSec === null || !isDir(direction) || !isStatus(status))
    return null;
  const category = deriveTransactionCategory(method);
  return { ...r, createdAtSec, direction, status, category };
};
export const makeTransactionsRepository = (s: Store): TransactionsRepository =>
  mkFiltered(s, "transactions", "transaction", normalizeTransaction);

// --- Wallet (Cashu proofs & operations) ---
const memoDecode = <R extends object, A>(
  decode: (input: unknown) => Option.Option<A>,
  project: (row: R) => unknown,
): ((row: R) => A | null) => {
  const cache = new WeakMap<R, A | null>();
  return (row) => {
    let v = cache.get(row);
    if (v === undefined)
      cache.set(row, (v = Option.getOrNull(decode(project(row)))));
    return v;
  };
};
const isoSec = (iso: string) => Math.max(1, Math.floor(Date.parse(iso) / 1000));
const s100 = D.NonEmptyString100.orThrow;
const s1k = D.NonEmptyString1000.orThrow;
const pos = Ev.PositiveInt.orThrow;

export const toStoredProof = memoDecode<M.CashuProofRow, S.StoredProof>(
  Schema.decodeUnknownOption(S.StoredProof),
  (r) => ({ ...r, C: r.c, createdAt: isoSec(r.createdAt) }),
);
export const toStoredOperation = memoDecode<
  M.CashuOperationRow,
  S.StoredOperation
>(Schema.decodeUnknownOption(S.StoredOperation), (r) => ({
  ...r,
  locked: fromBool(r.locked),
  expiresAt: r.expiresAtSec,
  createdAt: r.createdAtSec,
}));
const parseOpId = (id: string) => {
  const d = D.CashuOperationId.fromUnknown(id);
  return d.ok ? d.value : null;
};
const toOpId = (id: string) => {
  const v = parseOpId(id);
  if (!v) throw new Error("cashu operationId is not an Evolu id");
  return v;
};
const toErr = (error: string | null) => {
  const t = (error ?? "").trim().slice(0, 1000);
  return t || null;
};
const toProofCols = (
  p: S.NewProof,
  id: D.CashuProofId,
): C.WriteRow<RowOf<"cashuProof">> => ({
  id,
  mint: s1k(p.mint),
  unit: s100(p.unit),
  keysetId: s100(p.keysetId),
  amount: pos(p.amount),
  secret: s1k(p.secret),
  c: s1k(p.C),
  state: s100(p.state),
  ...(p.dleq !== null && { dleq: s1k(p.dleq) }),
  ...(p.operationId !== null && { operationId: toOpId(p.operationId) }),
});
const toProofPatch = (p: S.ProofPatch): C.Patch<RowOf<"cashuProof">> => ({
  ...(p.state !== undefined && { state: s100(p.state) }),
  ...(p.operationId !== undefined && {
    operationId: p.operationId === null ? null : toOpId(p.operationId),
  }),
});
function toOpRow(
  op: S.NewOperation,
  id: D.CashuOperationId,
): DIns<"cashuOperation">;
function toOpRow(
  op: S.NewOperation,
  id: D.CashuOperationId,
): Record<string, unknown> {
  const {
    createdAt: createdAtSec,
    expiresAt: expiresAtSec,
    error,
    ...rest
  } = op;
  const src: Record<string, unknown> = {
    ...rest,
    id,
    createdAtSec,
    expiresAtSec,
    error: toErr(error),
  };
  return Object.fromEntries(Object.entries(src).filter(([, v]) => v !== null));
}
const mergeProofs = (copies: RO<M.CashuProofRow>) => {
  const byId = new Map<string, M.CashuProofRow>();
  for (const c of copies) {
    const cur = byId.get(c.id);
    if (!cur || (c.state === "spent" && cur.state !== "spent"))
      byId.set(c.id, c);
  }
  return [...byId.values()].filter(
    (r) => r.state === "spent" || r.isDeleted !== 1,
  );
};
const decProofs = (rs: RO<M.CashuProofRow>) => filterMap(rs, toStoredProof);
const readProofs = (
  eff: Eff<RO<M.CashuProofRow>>,
  pred?: (r: M.CashuProofRow) => boolean,
) =>
  E.map(eff, (c) => {
    const m = mergeProofs(c);
    return decProofs(pred ? m.filter(pred) : m);
  });
const unspentFilter = {
  table: "cashuProof",
  column: "state",
  values: S.ProofState.literals.filter((s) => s !== "spent"),
} as const;
const opFilter = (values: RO<D.CashuOperationId>) =>
  ({
    table: "cashuProof",
    column: "operationId",
    values,
    matchTombstones: true,
  }) as const;

export interface WalletRepository {
  readonly proofs: S.ProofStoreService;
  readonly operations: S.OperationStoreService;
  readonly proofStore: Layer.Layer<S.ProofStore>;
  readonly operationStore: Layer.Layer<S.OperationStore>;
  readonly allProofs: Eff<RO<S.StoredProof>>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly subscribeOperations: (
    operationIds: RO<S.OperationId>,
    listener: () => void,
  ) => () => void;
}
export const makeWalletRepository = (store: Store): WalletRepository => {
  const opTbl = dom(store, "cashu", "cashuOperation");
  const cpIds = (ids: RO<D.CashuProofId>) =>
    store.copiesOfIds("cashu", "cashuProof", ids);
  const cpWhere = (
    c: "state" | "operationId" | "keysetId",
    v: RO<string>,
    o?: C.CopiesWhereOptions,
  ) => store.copiesWhere("cashu", "cashuProof", c, v, o);
  const proofs: S.ProofStoreService = {
    write: ({ insert = [], update = [] }) =>
      E.gen(function* () {
        const ins = insert.map((p) => ({ p, id: D.cashuProofIdFor(p.secret) }));
        const newest = new Map<string, M.CashuProofRow>();
        if (ins.length)
          for (const c of yield* cpIds(ins.map((x) => x.id)))
            if (!newest.has(c.id)) newest.set(c.id, c);
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const writes: Array<C.RowWrite<RowOf<"cashuProof">>> = [];
        const stored = ins.map(({ p, id }) => {
          const copy = newest.get(id);
          const prev = copy?.isDeleted === 1 ? undefined : copy;
          const row = toProofCols(p, id);
          writes.push(
            prev ? { kind: "update", id, patch: row } : { kind: "insert", row },
          );
          const createdAt = S.UnixSeconds.make(
            prev ? isoSec(prev.createdAt) : now,
          );
          return new S.StoredProof({ ...p, id: S.ProofId.make(id), createdAt });
        });
        for (const { id, patch } of update) {
          const d = D.CashuProofId.fromUnknown(id);
          if (d.ok)
            writes.push({
              kind: "update",
              id: d.value,
              patch: toProofPatch(patch),
            });
        }
        yield* store.write("cashu", "cashuProof", writes);
        yield* opTbl.maybeRotate;
        return stored;
      }).pipe(E.orDie),
    loadUnspent: readProofs(
      cpWhere("state", unspentFilter.values),
      (r) => r.state !== "spent",
    ),
    findBySecrets: (secrets) =>
      readProofs(cpIds(secrets.map(D.cashuProofIdFor))),
    findByOperation: (opId) => {
      const id = parseOpId(opId);
      if (!id) return E.succeed([]);
      const q = cpWhere("operationId", [id], { matchTombstones: true });
      return readProofs(q, (r) => r.operationId === id);
    },
    findOldestByKeysets: (ks) =>
      E.gen(function* () {
        const oldest = yield* store.oldestWhere(
          "cashu",
          "cashuProof",
          "keysetId",
          ks,
          "mint",
        );
        const bad = filterMap(oldest, (r) =>
          toStoredProof(r) ? null : r.keysetId,
        );
        if (!bad.length) return decProofs(oldest);
        const copies = yield* cpWhere("keysetId", bad, {
          matchTombstones: true,
        });
        const good = copies.filter((r) => toStoredProof(r) !== null);
        return decProofs([
          ...oldest,
          ...oldestPerValue(good, "keysetId", bad, "mint"),
        ]);
      }),
  };
  const operations: S.OperationStoreService = {
    insert: (op) =>
      E.gen(function* () {
        const id = D.cashuOperationIdFor(S.operationKeyOf(op));
        const row = toOpRow(op, id);
        const ex = yield* opTbl.byId(id);
        yield* ex ? opTbl.update(id, row) : opTbl.insert(row);
        return new S.StoredOperation({ ...op, id: S.OperationId.make(id) });
      }).pipe(E.orDie),
    update: (id, p) => {
      const opId = parseOpId(id);
      if (!opId) return E.void;
      const patch = {
        ...p,
        ...(p.error !== undefined && { error: toErr(p.error) }),
      };
      return noNotFound(opTbl.update(opId, patch)).pipe(E.orDie);
    },
    loadAll: E.map(store.rows("cashu", "cashuOperation"), (rs) =>
      filterMap(rs, toStoredOperation),
    ),
  };
  return {
    proofs,
    operations,
    proofStore: Layer.succeed(S.ProofStore, proofs),
    operationStore: Layer.succeed(S.OperationStore, operations),
    allProofs: readProofs(store.copies("cashu", "cashuProof")),
    subscribe: (fn) => store.subscribeWhere("cashu", unspentFilter, fn),
    subscribeOperations: (opIds, fn) => {
      const ids = filterMap(opIds, parseOpId);
      return ids.length
        ? store.subscribeWhere("cashu", opFilter(ids), fn)
        : () => {};
    },
  };
};
