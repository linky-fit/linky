// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import { LegacyTokenRow, TokenText, UnixSeconds } from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linksync";
import { Effect, Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { deriveEvoluOwnerMnemonicsFromSlip39 as deriveMns } from "../utils/slip39Nostr";
import * as CT from "./cashuTokenState";
import type * as LQ from "./legacyLaneQueries";
import { readRowOwnerId } from "./rowOwnerId";
export const LANE_MIGRATION_DONE_STORAGE_KEY = "linky.laneMigration.done.v1";
const K_ING = "linky.laneMigration.ingested.v1";
const K_CHK = "linky.laneMigration.checkedAt.v1";
const END_MS = Date.UTC(2026, 8, 19) + 180 * 86_400_000;
const SCOPES = ["contacts", "cashu", "messages", "transactions"] as const;
type LScope = (typeof SCOPES)[number];
type LIdx = Readonly<Record<LScope, number>>;
export const isLaneMigrationDoneLocally = (kv: KeyValuePort) =>
  kv.getItem(LANE_MIGRATION_DONE_STORAGE_KEY) === "1";
export const markLaneMigrationDoneLocally = (kv: KeyValuePort) =>
  kv.setItem(LANE_MIGRATION_DONE_STORAGE_KEY, "1");
export const laneIngestKey = (ids: readonly string[], changes: number) =>
  JSON.stringify([[...ids].sort(), changes]);
export const readIngestedLanesKey = (kv: KeyValuePort) => kv.getItem(K_ING);
export const markLanesIngested = (kv: KeyValuePort, k: string) =>
  kv.setItem(K_ING, k);
export const readLanesCheckedAtMs = (kv: KeyValuePort): number | null => {
  const n = Number(kv.getItem(K_CHK));
  return Number.isFinite(n) && n > 0 ? n : null;
};
export const isLaneCheckDue = (kv: KeyValuePort, nowMs: number): boolean => {
  const at = readLanesCheckedAtMs(kv);
  return at === null || nowMs < at || nowMs - at >= 86_400_000;
};
export const markLanesChecked = (kv: KeyValuePort, ms: number) =>
  kv.setItem(K_CHK, String(ms));
export const isLaneGracePeriodActive = (nowMs: number) => nowMs < END_MS;
const ptrIdx = (v: string | null, scope: LScope): number | null => {
  const t = (v ?? "").trim();
  const m = new RegExp(`^${scope}-(\\d+)$`).exec(t);
  if (m) return Number(m[1]);
  if (!t.startsWith("{")) return null;
  try {
    const i = Reflect.get(Object(JSON.parse(t)), "index");
    return typeof i === "number" && Number.isInteger(i) && i >= 0 ? i : null;
  } catch {
    return null;
  }
};
export const readLegacyLaneIndexes = (
  rows: readonly LQ.OwnerMetaRow[],
  metaId: string,
): LIdx => {
  const out = { contacts: 0, cashu: 0, messages: 0, transactions: 0 };
  for (const s of SCOPES) {
    const ns = rows
      .filter(
        (r) =>
          readRowOwnerId(r) === metaId && r.scope === s && r.isDeleted !== 1,
      )
      .map((r) => ptrIdx(r.value, s) ?? 0);
    out[s] = Math.max(0, ...ns);
  }
  return out;
};
export const deriveLegacyLaneOwners = async (
  seed: string,
  indexes: LIdx,
): Promise<readonly LS.Owner[]> => {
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
    if (i > 0) await new Promise((r) => setTimeout(r, 0));
    const mn = (await deriveMns(seed, [reqs[i]!]))?.[0];
    if (mn === undefined) return [];
    const o = LS.laneOwnerFromMnemonic(mn);
    if (o) owners.push(o);
  }
  return owners;
};
export interface LegacyLaneSnapshot {
  readonly contacts: readonly LQ.LegacyContactRow[];
  readonly messages: readonly LQ.NostrMessageRow[];
  readonly reactions: readonly LQ.NostrReactionRow[];
  readonly tokens: readonly LQ.CashuTokenRow[];
  readonly proofs: readonly LQ.CashuProofRow[];
  readonly operations: readonly LQ.CashuOperationRow[];
  readonly transactions: readonly LQ.TransactionRow[];
  readonly identities: readonly LQ.NostrIdentityRow[];
  readonly ownerMeta: readonly LQ.OwnerMetaRow[];
}
export interface LaneMigrationReport {
  readonly counts: readonly {
    readonly scope: string;
    readonly table: string;
    readonly ingested: number;
    readonly skipped: number;
  }[];
}
type LRow = { readonly id: string } & LS.SystemColumns;
type SIn = LS.SystemColumns & Readonly<Record<string, unknown>>;
const SYS = ["ownerId", "createdAt", "updatedAt", "isDeleted"];
const REQ: Partial<Record<LS.LinkyTable, string>> = {
  setting: "key value",
  nostrIdentity: "nsec",
  contact: "",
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
  const req = REQ[t] ? REQ[t].split(" ") : [];
  if (typeof p.id !== "string" || !p.id || req.some((c) => p[c] === null))
    return null;
  const { ownerId, createdAt, updatedAt, isDeleted } = row;
  return { ...p, id: p.id, ownerId, createdAt, updatedAt, isDeleted };
}
function coalesce<R extends LRow>(rows: readonly R[]): readonly R[];
function coalesce(rows: readonly LRow[]): readonly LRow[] {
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
class LegacyError extends Schema.TaggedError<LegacyError>()("LegacyError", {
  detail: Schema.String,
}) {}
const encErr = Schema.encodeSync(Schema.fromJsonString(LegacyError));
const decTok = Schema.decodeUnknownOption(TokenText);
const parseTok = (v: string | null): TokenText | null => {
  const d = v === null ? null : decTok(v.trim());
  return d?._tag === "Some" ? d.value : null;
};
const portableErr = (err: string | null): string | null => {
  const t = (err ?? "").trim();
  if (!t) return null;
  try {
    const p: unknown = JSON.parse(t);
    if (
      typeof p === "object" &&
      p &&
      typeof Reflect.get(p, "_tag") === "string"
    )
      return t;
  } catch {
    /* Plain-text legacy error. */
  }
  return encErr(new LegacyError({ detail: t }));
};
const toLegacyTok = (r: LQ.CashuTokenRow): LegacyTokenRow | null => {
  if (r.isDeleted === LS.sqliteTrue) return null;
  const tok = parseTok(r.token);
  if (!tok) return null;
  const st =
    CT.normalizeCashuTokenState(r.state) ?? CT.CASHU_TOKEN_STATE_ACCEPTED;
  const orig = parseTok(r.originalTokenText) ?? parseTok(r.rawToken) ?? tok;
  const sec = Math.max(1, Math.floor(Date.parse(r.createdAt) / 1000));
  return new LegacyTokenRow({
    id: r.id,
    originalTokenText: orig,
    tokenText: tok,
    state: st,
    error: st === CT.CASHU_TOKEN_STATE_ERROR ? portableErr(r.error) : null,
    createdAt: UnixSeconds.make(sec),
  });
};
const DIRECT = LS.NonEmptyString100.orThrow("direct");
const METHODS: Record<string, string> = {
  contacts: "cashu_chat",
  lightning: "lightning_invoice",
};
const nn = <A>(xs: readonly (A | null)[]): readonly A[] =>
  xs.filter((v): v is A => v !== null);
const vis = <R extends LRow>(rows: readonly R[], ids: ReadonlySet<string>) =>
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
  readonly ingestLegacyTokens: (
    rows: readonly LegacyTokenRow[],
  ) => Promise<void>;
}): Promise<LaneMigrationReport> =>
  Effect.runPromise(
    Effect.gen(function* () {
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
        cands: readonly (LS.Row<LS.LinkyDbSchema[T]> | null)[],
      ) => {
        if (
          p.alreadyIngested &&
          LS.keepNewest(LS.linkyScopes[scope]) !== Infinity
        )
          return Effect.void;
        const rows = nn(cands);
        const skipped = cands.length - rows.length;
        return Effect.map(store.ingest(scope, table, rows), ({ ingested }) => {
          counts.push({ scope, table, ingested, skipped });
        });
      };
      const contacts = vis(sn.contacts, ids);
      const messages = vis(sn.messages, ids);
      const byCid = new Map(contacts.map((c) => [c.id, c]));
      const convId = LS.directConversationIdFor;
      yield* ing(
        "contacts",
        "contact",
        contacts.map((c) => toShard("contact", c)),
      );
      const convs = new Map<LS.ContactId, SIn>();
      for (const c of contacts)
        if (
          c.archivedAtSec ??
          c.chatLastSeenAtSec ??
          c.chatPeerSeenSinceSec ??
          c.chatPeerSeenAtSec
        )
          convs.set(c.id, c);
      for (const m of messages)
        if (m.contactId && !convs.has(m.contactId))
          convs.set(m.contactId, byCid.get(m.contactId) ?? m);
      const convRows = [...convs].map(([contactId, src]) => {
        const c = byCid.get(contactId);
        return toShard("conversation", {
          ...src,
          id: convId(contactId),
          kind: DIRECT,
          contactId,
          archivedAtSec: c?.archivedAtSec ?? null,
          lastSeenAtSec: c?.chatLastSeenAtSec ?? null,
          peerSeenSinceSec: c?.chatPeerSeenSinceSec ?? null,
          peerSeenAtSec: c?.chatPeerSeenAtSec ?? null,
        });
      });
      yield* ing("messages", "conversation", convRows);
      const msgRows = messages.map((m) =>
        m.contactId
          ? toShard("message", { ...m, conversationId: convId(m.contactId) })
          : null,
      );
      yield* ing("messages", "message", msgRows);
      const cidByR = new Map(
        messages.flatMap((m) =>
          m.rumorId && m.contactId ? [[m.rumorId, m.contactId] as const] : [],
        ),
      );
      const rxRows = vis(sn.reactions, ids).map((r) => {
        const cid = r.messageId ? cidByR.get(r.messageId) : undefined;
        return cid
          ? toShard("reaction", { ...r, conversationId: convId(cid) })
          : null;
      });
      yield* ing("messages", "reaction", rxRows);
      yield* ing(
        "cashu",
        "cashuProof",
        vis(sn.proofs, ids).map((r) => toShard("cashuProof", r)),
      );
      yield* ing(
        "cashu",
        "cashuOperation",
        vis(sn.operations, ids).map((r) => toShard("cashuOperation", r)),
      );
      const toks = vis(sn.tokens, ids);
      const lToks = nn(toks.map(toLegacyTok));
      if (lToks.length)
        yield* Effect.promise(() => p.ingestLegacyTokens(lToks));
      counts.push({
        scope: "cashu",
        table: "cashuToken",
        ingested: lToks.length,
        skipped: toks.length - lToks.length,
      });
      const txRows = vis(sn.transactions, ids).map((t) => {
        const method =
          t.method ?? (t.category ? (METHODS[t.category] ?? null) : null);
        return toShard("transaction", { ...t, method });
      });
      yield* ing("transactions", "transaction", txRows);
      const nid = vis(sn.identities, ids)
        .filter((i) => i.isDeleted !== 1)
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      yield* ing(
        "identity",
        "nostrIdentity",
        nid
          ? [toShard("nostrIdentity", { ...nid, id: LS.activeNostrIdentityId })]
          : [],
      );
      const meta = vis(sn.ownerMeta, ids);
      const sets: (LS.Row<LS.LinkyDbSchema["setting"]> | null)[] = [];
      const addSet = (
        key: "onboardingTutorial" | "defaultMint",
        row: LQ.OwnerMetaRow | undefined,
      ) => {
        if (row)
          sets.push(
            toShard("setting", { ...row, id: LS.settingIdFor(key), key }),
          );
      };
      addSet(
        "onboardingTutorial",
        meta.find(
          (r) => r.scope === "onboardingTutorial" && r.value === "dismissed",
        ),
      );
      addSet(
        "defaultMint",
        meta.find((r) => r.scope === "defaultMint" && r.value !== null),
      );
      yield* ing("meta", "setting", sets);
      return { counts };
    }),
  );
