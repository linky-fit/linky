import * as Evolu from "@evolu/common";
import { LegacyTokenRow, TokenText, UnixSeconds } from "@linky-fit/linkshu";
import { isRumorId, parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import * as LS from "@linky-fit/linksync";
import { type LinkyEvolu, LinkyEvoluSchema } from "@linky-fit/linksync/evolu";
import { Effect as E, Option as O, Schema as S } from "effect";
import type { KeyValuePort as KV } from "../platform";
import type { ShardSummary } from "../react/misc";
import * as U from "../utils";
import { normalizeLegacyLocalMessage, toUnknownSenderWriteRow } from "./chat";
import { readUnknownContactIdPubkey } from "./contacts";
import * as CT from "./wallet";
type Arr<T> = readonly T[];
type Str = string | null;
export { ContactId, TransactionId } from "@linky-fit/linksync";
export const archivesToCopy = (
  cs: Arr<LS.ContactRecord>,
  convs: Arr<LS.ConversationRecord>,
) => {
  const byId = new Map(cs.map((c) => [c.id, c]));
  return convs.flatMap(({ archivedAtSec, contactId, id }) => {
    const c = contactId === null ? null : byId.get(contactId);
    return archivedAtSec !== null && c && c.archivedAtSec === null
      ? [{ contactId: c.id, conversationId: id, archivedAtSec }]
      : [];
  });
};
export const deriveEvoluServerState = (o: {
  evoluHasError: boolean;
  isOffline: boolean;
  state: U.ConnectionState | undefined;
  syncOwnerId: Str;
}): U.EvoluSyncState =>
  o.isOffline
    ? "offline"
    : o.state === "connected"
      ? o.syncOwnerId && !o.evoluHasError
        ? "synced"
        : "notSynced"
      : o.state === "disconnected"
        ? "unreachable"
        : "syncing";
const KW = "linky.evolu.wipePending.v1";
const KH = "linky.listings.hidden.v1";
const KD = "linky.laneMigration.done.v1";
const KI = "linky.laneMigration.ingested.v1";
const KC = "linky.laneMigration.checkedAt.v1";
export const EVOLU_WIPE_PENDING_STORAGE_KEY = KW;
export const LOCAL_HIDDEN_LISTINGS_KEY = KH;
export const LANE_MIGRATION_DONE_STORAGE_KEY = KD;
const PendingWipe = S.Struct({
  ownerId: S.declare((v): v is LS.OwnerId => LS.OwnerId.is(v)),
  token: S.String,
});
export const writePendingEvoluWipe = (kv: KV, ownerId: LS.OwnerId) =>
  kv.trySetItem(KW, JSON.stringify({ ownerId, token: U.makeLocalId() }));
export const readPendingEvoluWipe = (kv: KV) =>
  U.readKvJson(kv, KW, S.NullOr(PendingWipe), null);
export const readLocalHiddenListings = (kv: KV): Arr<string> =>
  U.readKvJson(kv, KH, S.Array(S.String), []);
export const forgetLocalHiddenListings = (kv: KV) => kv.removeItem(KH);
const decIds = S.decodeUnknownOption(S.fromJsonString(S.Array(S.String)));
export const hiddenListingsToMove = (
  keys: Arr<string>,
  cs: Arr<Pick<LS.ContactRecord, "id" | "npub" | "hiddenListingIdsJson">>,
) => {
  const moves: { readonly author: Pubkey; readonly listingId: string }[] = [];
  const add = (author: Pubkey | null, listingId: string) => {
    if (author && listingId.length > 0 && listingId.length <= 1000)
      moves.push({ author, listingId });
  };
  for (const k of keys) {
    const i = k.indexOf(":");
    if (i > 0) add(parsePubkey(k.slice(0, i)), k.slice(i + 1));
  }
  const contactsToClear: LS.ContactId[] = [];
  for (const c of cs) {
    const npub = U.normalizeNpubIdentifier(c.npub ?? "");
    const a = npub ? parsePubkey(npub) : null;
    if (c.hiddenListingIdsJson === null || !a) continue;
    contactsToClear.push(c.id);
    for (const id of O.getOrElse(decIds(c.hiddenListingIdsJson), () => []))
      add(a, id);
  }
  return { moves, contactsToClear };
};
export const readRowOwnerId = (r: unknown) =>
  U.trimString(U.readField(r, "ownerId"));
const END_MS = Date.UTC(2026, 8, 19) + 180 * 86_400_000;
const SCOPES = ["contacts", "cashu", "messages", "transactions"] as const;
type LScope = (typeof SCOPES)[number];
type LIdx = Readonly<Record<LScope, number>>;
export const isLaneMigrationDoneLocally = (kv: KV) => kv.getItem(KD) === "1";
export const markLaneMigrationDoneLocally = (kv: KV) => kv.setItem(KD, "1");
export const laneIngestKey = (ids: Arr<string>, n: number) =>
  JSON.stringify([[...ids].sort(), n]);
export const readIngestedLanesKey = (kv: KV) => kv.getItem(KI);
export const markLanesIngested = (kv: KV, k: string) => kv.setItem(KI, k);
export const readLanesCheckedAtMs = (kv: KV) => {
  const n = Number(kv.getItem(KC));
  return Number.isFinite(n) && n > 0 ? n : null;
};
export const isLaneCheckDue = (kv: KV, now: number) => {
  const at = readLanesCheckedAtMs(kv);
  return at === null || now < at || now - at >= 86_400_000;
};
export const markLanesChecked = (kv: KV, ms: number) =>
  kv.setItem(KC, String(ms));
export const isLaneGracePeriodActive = (ms: number) => ms < END_MS;
const ptrIdx = (v: Str, scope: LScope) => {
  const t = (v ?? "").trim();
  const m = new RegExp(`^${scope}-(\\d+)$`).exec(t);
  if (m) return Number(m[1]);
  if (!t.startsWith("{")) return null;
  try {
    const i: unknown = Reflect.get(Object(JSON.parse(t)), "index");
    return typeof i === "number" && Number.isInteger(i) && i >= 0 ? i : null;
  } catch {
    return null;
  }
};
export const readLegacyLaneIndexes = (
  rows: Arr<OwnerMetaRow>,
  metaId: string,
): LIdx => {
  const out = { contacts: 0, cashu: 0, messages: 0, transactions: 0 };
  for (const s of SCOPES)
    out[s] = Math.max(
      0,
      ...rows.flatMap((r) =>
        readRowOwnerId(r) === metaId && r.scope === s && r.isDeleted !== 1
          ? [ptrIdx(r.value, s) ?? 0]
          : [],
      ),
    );
  return out;
};
export const deriveLegacyLaneOwners = async (seed: string, indexes: LIdx) => {
  const reqs = [
    { role: "identity" as const, index: 0 },
    ...SCOPES.flatMap((role) =>
      Array.from({ length: indexes[role] + 1 }, (_, index) => ({
        role,
        index,
      })),
    ),
  ];
  const owners: LS.Owner[] = [];
  for (let i = 0; i < reqs.length; i += 1) {
    if (i > 0) await U.sleep(0);
    const mn = (
      await U.deriveEvoluOwnerMnemonicsFromSlip39(seed, [reqs[i]!])
    )?.[0];
    if (mn === undefined) return [];
    const o = LS.laneOwnerFromMnemonic(mn);
    if (o) owners.push(o);
  }
  return owners;
};
export interface LegacyLaneSnapshot {
  readonly contacts: Arr<LegacyContactRow>;
  readonly messages: Arr<NostrMessageRow>;
  readonly reactions: Arr<NostrReactionRow>;
  readonly tokens: Arr<CashuTokenRow>;
  readonly proofs: Arr<CashuProofRow>;
  readonly operations: Arr<CashuOperationRow>;
  readonly transactions: Arr<TransactionRow>;
  readonly identities: Arr<NostrIdentityRow>;
  readonly ownerMeta: Arr<OwnerMetaRow>;
}
type LRow = { readonly id: string } & LS.SystemColumns;
type SIn = LS.SystemColumns & Readonly<Record<string, unknown>>;
const SYS = ["ownerId", "createdAt", "updatedAt", "isDeleted"];
const REQ: Partial<Record<LS.LinkyTable, string>> = {
  setting: "key value",
  nostrIdentity: "nsec",
  conversation: "kind",
  message: "conversationId direction content wrapId createdAtSec",
  reaction: "conversationId messageId reactorPubkey emoji createdAtSec wrapId",
  cashuProof: "mint unit keysetId amount secret c state",
  cashuOperation: "kind status mint unit amount createdAtSec",
  transaction: "createdAtSec direction status",
};
function toShard<T extends LS.LinkyTable>(
  t: T,
  row: SIn,
): LS.Row<LS.LinkyDbSchema[T]> | null;
function toShard(t: LS.LinkyTable, row: SIn): LS.Row<LS.Columns> | null {
  const p = Object.fromEntries(
    LS.linkyTableColumns[t].map((c) => [c, Reflect.get(row, c) ?? null]),
  );
  const req = REQ[t]?.split(" ") ?? [];
  if (typeof p.id !== "string" || !p.id || req.some((c) => p[c] === null))
    return null;
  const { ownerId, createdAt, updatedAt, isDeleted } = row;
  return { ...p, id: p.id, ownerId, createdAt, updatedAt, isDeleted };
}
function coalesce<R extends LRow>(rows: Arr<R>): Arr<R>;
function coalesce(rows: Arr<LRow>): Arr<LRow> {
  const byId = new Map<string, LRow>();
  for (const r of [...rows].sort((a, b) =>
    a.updatedAt.localeCompare(b.updatedAt),
  )) {
    const prev = byId.get(r.id);
    if (!prev) {
      byId.set(r.id, r);
      continue;
    }
    const m: Record<string, unknown> = { ...prev };
    for (const [k, v] of Object.entries(r))
      if (v !== null || SYS.includes(k)) m[k] = v;
    const { id, ownerId, updatedAt, isDeleted } = r;
    byId.set(id, {
      ...m,
      id,
      ownerId,
      createdAt: prev.createdAt,
      updatedAt,
      isDeleted,
    });
  }
  return [...byId.values()];
}
class LegacyError extends S.TaggedError<LegacyError>()("LegacyError", {
  detail: S.String,
}) {}
const encErr = S.encodeSync(S.fromJsonString(LegacyError));
const decTok = S.decodeUnknownOption(TokenText);
const parseTok = (v: Str) =>
  v === null ? null : O.getOrNull(decTok(v.trim()));
const portableErr = (err: Str) => {
  const t = (err ?? "").trim();
  if (!t) return null;
  try {
    const p: unknown = JSON.parse(t);
    if (U.isRecord(p) && typeof p._tag === "string") return t;
  } catch {
    /* plain-text legacy error */
  }
  return encErr(new LegacyError({ detail: t }));
};
const toLegacyTok = (r: CashuTokenRow) => {
  const tok = r.isDeleted === LS.sqliteTrue ? null : parseTok(r.token);
  if (!tok) return null;
  const st =
    CT.normalizeCashuTokenState(r.state) ?? CT.CASHU_TOKEN_STATE_ACCEPTED;
  return new LegacyTokenRow({
    id: r.id,
    originalTokenText:
      parseTok(r.originalTokenText) ?? parseTok(r.rawToken) ?? tok,
    tokenText: tok,
    state: st,
    error: st === CT.CASHU_TOKEN_STATE_ERROR ? portableErr(r.error) : null,
    createdAt: UnixSeconds.make(
      Math.max(1, Math.floor(Date.parse(r.createdAt) / 1000)),
    ),
  });
};
const DIRECT = LS.NonEmptyString100.orThrow("direct");
const METHODS: Record<string, string> = {
  contacts: "cashu_chat",
  lightning: "lightning_invoice",
};
const nn = <A>(xs: Arr<A | null>) => xs.filter((v): v is A => v !== null);
const vis = <R extends LRow>(rows: Arr<R>, ids: ReadonlySet<string>) =>
  coalesce(
    rows
      .filter((r) => ids.has(r.ownerId))
      .map((r) => ({ ...r, updatedAt: r.updatedAt ?? r.createdAt })),
  );
export const runLaneToShardMigration = (p: {
  readonly store: LS.LinkyStore;
  readonly snapshot: LegacyLaneSnapshot;
  readonly legacyOwnerIds: ReadonlySet<string>;
  readonly alreadyIngested: boolean;
  readonly ingestLegacyTokens: (rows: Arr<LegacyTokenRow>) => Promise<void>;
}) =>
  E.runPromise(
    E.gen(function* () {
      const { store, snapshot: sn, legacyOwnerIds: ids } = p;
      const counts: {
        scope: string;
        table: string;
        ingested: number;
        skipped: number;
      }[] = [];
      const ing = <S extends LS.LinkyScope, T extends LS.TableOf<S>>(
        scope: S,
        table: T,
        cands: Arr<LS.Row<LS.LinkyDbSchema[T]> | null>,
      ) => {
        if (
          p.alreadyIngested &&
          LS.keepNewest(LS.linkyScopes[scope]) !== Infinity
        )
          return E.void;
        const rows = nn(cands);
        const skipped = cands.length - rows.length;
        return E.map(store.ingest(scope, table, rows), ({ ingested }) => {
          counts.push({ scope, table, ingested, skipped });
        });
      };
      const ingMap = <S extends LS.LinkyScope, T extends LS.TableOf<S>, R>(
        s: S,
        t: T,
        xs: Arr<R>,
        fn: (r: R) => SIn | null,
      ) =>
        ing(
          s,
          t,
          xs.map((r) => {
            const v = fn(r);
            return v && toShard(t, v);
          }),
        );
      const cs = vis(sn.contacts, ids);
      const ms = vis(sn.messages, ids);
      const byC = new Map(cs.map((c) => [c.id, c]));
      const convId = LS.directConversationIdFor;
      yield* ingMap("contacts", "contact", cs, (c) => c);
      const convs = new Map<LS.ContactId, SIn>();
      for (const c of cs)
        if (
          c.archivedAtSec ??
          c.chatLastSeenAtSec ??
          c.chatPeerSeenSinceSec ??
          c.chatPeerSeenAtSec
        )
          convs.set(c.id, c);
      for (const m of ms)
        if (m.contactId && !convs.has(m.contactId))
          convs.set(m.contactId, byC.get(m.contactId) ?? m);
      yield* ingMap("messages", "conversation", [...convs], ([cid, src]) => {
        const c = byC.get(cid);
        return {
          ...src,
          id: convId(cid),
          kind: DIRECT,
          contactId: cid,
          archivedAtSec: c?.archivedAtSec ?? null,
          lastSeenAtSec: c?.chatLastSeenAtSec ?? null,
          peerSeenSinceSec: c?.chatPeerSeenSinceSec ?? null,
          peerSeenAtSec: c?.chatPeerSeenAtSec ?? null,
        };
      });
      yield* ingMap("messages", "message", ms, (m) =>
        m.contactId ? { ...m, conversationId: convId(m.contactId) } : null,
      );
      const cidByR = new Map(
        ms.flatMap((m) =>
          m.rumorId && m.contactId ? [[m.rumorId, m.contactId] as const] : [],
        ),
      );
      yield* ingMap("messages", "reaction", vis(sn.reactions, ids), (r) => {
        const cid = r.messageId ? cidByR.get(r.messageId) : undefined;
        return cid ? { ...r, conversationId: convId(cid) } : null;
      });
      yield* ingMap("cashu", "cashuProof", vis(sn.proofs, ids), (r) => r);
      yield* ingMap(
        "cashu",
        "cashuOperation",
        vis(sn.operations, ids),
        (r) => r,
      );
      const toks = vis(sn.tokens, ids);
      const lToks = nn(toks.map(toLegacyTok));
      if (lToks.length) yield* E.promise(() => p.ingestLegacyTokens(lToks));
      counts.push({
        scope: "cashu",
        table: "cashuToken",
        ingested: lToks.length,
        skipped: toks.length - lToks.length,
      });
      yield* ingMap(
        "transactions",
        "transaction",
        vis(sn.transactions, ids),
        (t) => ({
          ...t,
          method:
            t.method ?? (t.category ? (METHODS[t.category] ?? null) : null),
        }),
      );
      const nid = vis(sn.identities, ids)
        .filter((i) => i.isDeleted !== 1)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      yield* ingMap("identity", "nostrIdentity", nid ? [nid] : [], (n) => ({
        ...n,
        id: LS.activeNostrIdentityId,
      }));
      const meta = vis(sn.ownerMeta, ids);
      const sets = (
        [
          ["onboardingTutorial", (v: Str) => v === "dismissed"],
          ["defaultMint", (v: Str) => v !== null],
        ] as const
      ).flatMap(([key, ok]) => {
        const r = meta.find((m) => m.scope === key && ok(m.value));
        return r ? [{ ...r, id: LS.settingIdFor(key), key }] : [];
      });
      yield* ingMap("meta", "setting", sets, (r) => r);
      return { counts };
    }),
  );
const q = Evolu.createQueryBuilder(LinkyEvoluSchema);
export const ownerMetaAllQuery = q((d) =>
  d.selectFrom("ownerMeta").selectAll(),
);
export const nostrIdentitiesAllQuery = q((d) =>
  d.selectFrom("nostrIdentity").selectAll(),
);
export const cashuTokensAllQuery = q((d) =>
  d.selectFrom("cashuToken").selectAll().orderBy("createdAt", "desc"),
);
export const cashuProofsAllQuery = q((d) =>
  d.selectFrom("cashuProof").selectAll(),
);
export const cashuOperationsAllQuery = q((d) =>
  d.selectFrom("cashuOperation").selectAll(),
);
export const contactsAllQuery = q((d) => d.selectFrom("contact").selectAll());
export const nostrMessagesAllQuery = q((d) =>
  d.selectFrom("nostrMessage").selectAll(),
);
export const nostrReactionsAllQuery = q((d) =>
  d.selectFrom("nostrReaction").selectAll(),
);
export const transactionsAllQuery = q((d) =>
  d.selectFrom("transaction").selectAll(),
);
const TABLES =
  "contact nostrMessage nostrReaction cashuToken cashuProof cashuOperation transaction nostrIdentity ownerMeta".split(
    " ",
  );
export const rawQuery = <R extends Evolu.Row>(
  sub: ReturnType<typeof Evolu.kyselySql<R>>,
  alias: string,
) => q((db) => db.selectFrom(sub.as(alias)).selectAll());
export const createLegacyChangeCountQuery = (ids: Arr<Evolu.OwnerId>) => {
  const s = Evolu.kyselySql;
  return rawQuery(
    s<{
      changes: number;
    }>`(select count(*) as changes from evolu_history where "ownerId" in (${s.join(ids.map(Evolu.ownerIdToOwnerIdBytes))}) and "table" in (${s.join(TABLES)}) and not ("table" = 'cashuProof' and "column" in ('state', 'updatedAt')))`,
    "history",
  );
};
export const createLegacyUnspentProofCopiesQuery = (ids: Arr<Evolu.OwnerId>) =>
  q((db) =>
    db
      .selectFrom("cashuProof")
      .select(["id", "ownerId", "state"])
      .where(
        "id",
        "in",
        db
          .selectFrom("cashuProof")
          .select("id")
          .where("ownerId", "in", ids)
          .where((eb) =>
            eb.or([
              eb("state", "is", null),
              eb("state", "!=", LS.NonEmptyString100.orThrow("spent")),
            ]),
          ),
      ),
  );
type LegacyRow<R extends { readonly createdAt: string }> = Omit<
  R,
  "updatedAt"
> & { readonly updatedAt: R["createdAt"] };
export const loadLegacyRows = async <
  R extends Evolu.Row & {
    readonly createdAt: Evolu.DateIso;
    readonly updatedAt: Evolu.DateIso | null;
  },
>(
  evolu: LinkyEvolu,
  query: Evolu.Query<typeof LinkyEvoluSchema, R>,
): Promise<Arr<LegacyRow<R>>> =>
  (await evolu.loadQuery(query, { cache: false })).map((r) => ({
    ...r,
    updatedAt: r.updatedAt ?? r.createdAt,
  }));
export type LegacyContactRow = LegacyRow<typeof contactsAllQuery.Row>;
export type NostrMessageRow = LegacyRow<typeof nostrMessagesAllQuery.Row>;
export type NostrReactionRow = LegacyRow<typeof nostrReactionsAllQuery.Row>;
export type TransactionRow = LegacyRow<typeof transactionsAllQuery.Row>;
export type CashuTokenRow = LegacyRow<typeof cashuTokensAllQuery.Row>;
export type CashuProofRow = LegacyRow<typeof cashuProofsAllQuery.Row>;
export type CashuOperationRow = LegacyRow<typeof cashuOperationsAllQuery.Row>;
export type OwnerMetaRow = LegacyRow<typeof ownerMetaAllQuery.Row>;
export type NostrIdentityRow = LegacyRow<typeof nostrIdentitiesAllQuery.Row>;
const SHARD_SCOPES = Object.keys(LS.linkyScopes).filter(
  (s): s is LS.LinkyScope => Object.hasOwn(LS.linkyScopes, s),
);
export const scopeOfTable = (table: string): LS.LinkyScope | null =>
  SHARD_SCOPES.find((s) => LS.linkyScopes[s].tables.some((k) => k === table)) ??
  null;
export const filterRowsToVisibleShards = <Row>(
  table: string,
  rows: Arr<Row>,
  shards: Arr<ShardSummary>,
  ownerIdOf: (row: Row) => string,
): Arr<Row> => {
  const scope = scopeOfTable(table);
  const summary = scope && shards.find((s) => s.scope === scope);
  if (!summary) return rows;
  const visible = new Set(summary.visibleOwnerIds);
  return rows.filter((r) => visible.has(ownerIdOf(r)));
};
export const unknownSenderOverlayKey = (ownerId: string) =>
  `${U.LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX}.overlay.${ownerId}`;
export const overlayRowsToImport = (
  overlay: Arr<Record<string, unknown>>,
  isBlocked: (pk: string) => boolean,
): Arr<LS.UnknownSenderMessageInsert> =>
  overlay.flatMap((entry) => {
    const m = normalizeLegacyLocalMessage(entry);
    const pk = m && readUnknownContactIdPubkey(m.contactId);
    if (!m || !pk || isBlocked(pk)) return [];
    const rid = U.trimString(m.rumorId);
    const st = LS.MessageId.fromUnknown(m.id);
    const id = isRumorId(rid)
      ? LS.nostrMessageIdFor(rid)
      : st.ok
        ? st.value
        : LS.createId<"Message">();
    const row = toUnknownSenderWriteRow(id, pk, m, m.wrapId);
    return row ? [row] : [];
  });
