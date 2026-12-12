// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import {
  activeNostrIdentityId,
  directConversationIdFor,
  keepNewest,
  laneOwnerFromMnemonic,
  linkyScopes,
  linkyTableColumns,
  NonEmptyString100,
  settingIdFor,
  sqliteTrue,
  type Columns,
  type ContactId,
  type LinkyDbSchema,
  type LinkyScope,
  type LinkyStore,
  type LinkyTable,
  type Owner,
  type Row,
  type SystemColumns,
  type TableOf,
} from "@linky-fit/linksync";
import { LegacyTokenRow, TokenText, UnixSeconds } from "@linky-fit/linkshu";
import { Effect, Schema } from "effect";
import {
  CASHU_TOKEN_STATE_ACCEPTED,
  CASHU_TOKEN_STATE_ERROR,
  normalizeCashuTokenState,
} from "./cashuTokenState";
import type {
  CashuOperationRow,
  CashuProofRow,
  CashuTokenRow,
  LegacyContactRow,
  NostrIdentityRow,
  NostrMessageRow,
  NostrReactionRow,
  OwnerMetaRow,
  TransactionRow,
} from "./legacyLaneQueries";
import type { KeyValuePort } from "../platform/ports";
import { deriveEvoluOwnerMnemonicsFromSlip39 } from "../utils/slip39Nostr";
import { readRowOwnerId } from "./rowOwnerId";

export const LANE_MIGRATION_DONE_STORAGE_KEY = "linky.laneMigration.done.v1";
const LANES_INGESTED_STORAGE_KEY = "linky.laneMigration.ingested.v1";
const LANES_CHECKED_AT_STORAGE_KEY = "linky.laneMigration.checkedAt.v1";
const LANE_MIGRATION_END_MS = Date.UTC(2026, 8, 19) + 180 * 24 * 60 * 60 * 1000;
const LANE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LEGACY_LANE_SCOPES = [
  "contacts",
  "cashu",
  "messages",
  "transactions",
] as const;
type LegacyLaneScope = (typeof LEGACY_LANE_SCOPES)[number];
type LegacyLaneIndexes = Readonly<Record<LegacyLaneScope, number>>;

export const isLaneMigrationDoneLocally = (kv: KeyValuePort): boolean =>
  kv.getItem(LANE_MIGRATION_DONE_STORAGE_KEY) === "1";

export const markLaneMigrationDoneLocally = (kv: KeyValuePort): void =>
  kv.setItem(LANE_MIGRATION_DONE_STORAGE_KEY, "1");

export const laneIngestKey = (
  ownerIds: ReadonlyArray<string>,
  changes: number,
): string => JSON.stringify([[...ownerIds].sort(), changes]);

export const readIngestedLanesKey = (kv: KeyValuePort): string | null =>
  kv.getItem(LANES_INGESTED_STORAGE_KEY);

export const markLanesIngested = (kv: KeyValuePort, key: string): void =>
  kv.setItem(LANES_INGESTED_STORAGE_KEY, key);

export const readLanesCheckedAtMs = (kv: KeyValuePort): number | null => {
  const stored = Number(kv.getItem(LANES_CHECKED_AT_STORAGE_KEY));
  return Number.isFinite(stored) && stored > 0 ? stored : null;
};

export const isLaneCheckDue = (kv: KeyValuePort, nowMs: number): boolean => {
  const checkedAtMs = readLanesCheckedAtMs(kv);
  return (
    checkedAtMs === null ||
    nowMs < checkedAtMs ||
    nowMs - checkedAtMs >= LANE_CHECK_INTERVAL_MS
  );
};

export const markLanesChecked = (kv: KeyValuePort, nowMs: number): void =>
  kv.setItem(LANES_CHECKED_AT_STORAGE_KEY, String(nowMs));

export const isLaneGracePeriodActive = (nowMs: number): boolean =>
  nowMs < LANE_MIGRATION_END_MS;

const legacyPointerIndex = (
  value: string | null,
  scope: LegacyLaneScope,
): number | null => {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  const plain = new RegExp(`^${scope}-(\\d+)$`).exec(trimmed);
  if (plain) return Number(plain[1]);
  if (!trimmed.startsWith("{")) return null;
  try {
    const index = Reflect.get(Object(JSON.parse(trimmed)), "index");
    return typeof index === "number" && Number.isInteger(index) && index >= 0
      ? index
      : null;
  } catch {
    return null;
  }
};

export const readLegacyLaneIndexes = (
  ownerMetaRows: ReadonlyArray<OwnerMetaRow>,
  metaOwnerId: string,
): LegacyLaneIndexes => {
  const indexes = { contacts: 0, cashu: 0, messages: 0, transactions: 0 };
  for (const scope of LEGACY_LANE_SCOPES) {
    indexes[scope] = Math.max(
      0,
      ...ownerMetaRows
        .filter(
          (row) =>
            readRowOwnerId(row) === metaOwnerId &&
            row.scope === scope &&
            row.isDeleted !== 1,
        )
        .map((row) => legacyPointerIndex(row.value, scope) ?? 0),
    );
  }
  return indexes;
};

export const deriveLegacyLaneOwners = async (
  slip39Seed: string,
  indexes: LegacyLaneIndexes,
): Promise<ReadonlyArray<Owner>> => {
  const requests = [
    { role: "identity" as const, index: 0 },
    ...LEGACY_LANE_SCOPES.flatMap((scope) =>
      Array.from({ length: indexes[scope] + 1 }, (_, index) => ({
        role: scope,
        index,
      })),
    ),
  ];
  const owners: Owner[] = [];
  for (let i = 0; i < requests.length; i += 1) {
    // Yield between lanes so Hermes PBKDF2 derivation does not freeze boot.
    if (i > 0) await new Promise((r) => setTimeout(r, 0));
    const mnemonics = await deriveEvoluOwnerMnemonicsFromSlip39(slip39Seed, [
      requests[i]!,
    ]);
    const mnemonic = mnemonics?.[0];
    if (mnemonic === undefined) return [];
    const owner = laneOwnerFromMnemonic(mnemonic);
    if (owner !== null) owners.push(owner);
  }
  return owners;
};

export interface LegacyLaneSnapshot {
  readonly contacts: ReadonlyArray<LegacyContactRow>;
  readonly messages: ReadonlyArray<NostrMessageRow>;
  readonly reactions: ReadonlyArray<NostrReactionRow>;
  readonly tokens: ReadonlyArray<CashuTokenRow>;
  readonly proofs: ReadonlyArray<CashuProofRow>;
  readonly operations: ReadonlyArray<CashuOperationRow>;
  readonly transactions: ReadonlyArray<TransactionRow>;
  readonly identities: ReadonlyArray<NostrIdentityRow>;
  readonly ownerMeta: ReadonlyArray<OwnerMetaRow>;
}

type LegacyRow = { readonly id: string } & SystemColumns;
type ShardRowInput = SystemColumns & Readonly<Record<string, unknown>>;

const SYSTEM_COLUMNS = ["ownerId", "createdAt", "updatedAt", "isDeleted"];
const REQUIRED_COLUMNS: Partial<Record<LinkyTable, ReadonlyArray<string>>> = {
  setting: ["key", "value"],
  nostrIdentity: ["nsec"],
  contact: [],
  conversation: ["kind"],
  message: ["conversationId", "direction", "content", "wrapId", "createdAtSec"],
  reaction: [
    "conversationId",
    "messageId",
    "reactorPubkey",
    "emoji",
    "createdAtSec",
    "wrapId",
  ],
  cashuProof: ["mint", "unit", "keysetId", "amount", "secret", "c", "state"],
  cashuOperation: ["kind", "status", "mint", "unit", "amount", "createdAtSec"],
  transaction: ["createdAtSec", "direction", "status"],
};

function toShardRow<T extends LinkyTable>(
  table: T,
  row: ShardRowInput,
): Row<LinkyDbSchema[T]> | null;
function toShardRow(
  table: LinkyTable,
  row: ShardRowInput,
): Row<Columns> | null {
  const picked = Object.fromEntries(
    linkyTableColumns[table].map((c) => [c, Reflect.get(row, c) ?? null]),
  );
  const id = picked.id;
  if (typeof id !== "string" || !id) return null;
  if ((REQUIRED_COLUMNS[table] ?? []).some((c) => picked[c] === null))
    return null;
  return {
    ...picked,
    id,
    ownerId: row.ownerId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    isDeleted: row.isDeleted,
  };
}

function coalesceById<R extends LegacyRow>(
  rows: ReadonlyArray<R>,
): ReadonlyArray<R>;
function coalesceById(
  rows: ReadonlyArray<LegacyRow>,
): ReadonlyArray<LegacyRow> {
  const byId = new Map<string, LegacyRow>();
  for (const row of [...rows].sort((a, b) =>
    a.updatedAt.localeCompare(b.updatedAt),
  )) {
    const prev = byId.get(row.id);
    if (!prev) {
      byId.set(row.id, row);
      continue;
    }
    const merged: Record<string, unknown> = { ...prev };
    for (const [col, val] of Object.entries(row)) {
      if (val !== null || SYSTEM_COLUMNS.includes(col)) merged[col] = val;
    }
    byId.set(row.id, {
      ...merged,
      id: row.id,
      ownerId: row.ownerId,
      createdAt: prev.createdAt,
      updatedAt: row.updatedAt,
      isDeleted: row.isDeleted,
    });
  }
  return [...byId.values()];
}

class LegacyError extends Schema.TaggedError<LegacyError>()("LegacyError", {
  detail: Schema.String,
}) {}

const encodeLegacyError = Schema.encodeSync(Schema.fromJsonString(LegacyError));
const decodeTokenText = Schema.decodeUnknownOption(TokenText);
const parseTokenText = (value: string | null): TokenText | null => {
  if (value === null) return null;
  const decoded = decodeTokenText(value.trim());
  return decoded._tag === "Some" ? decoded.value : null;
};

const toPortableErrorText = (error: string | null): string | null => {
  const text = (error ?? "").trim();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof Reflect.get(parsed, "_tag") === "string"
    )
      return text;
  } catch {
    // Plain-text legacy error falls through to tagged encoding.
  }
  return encodeLegacyError(new LegacyError({ detail: text }));
};

const toLegacyTokenRow = (row: CashuTokenRow): LegacyTokenRow | null => {
  if (row.isDeleted === sqliteTrue) return null;
  const tokenText = parseTokenText(row.token);
  if (tokenText === null) return null;
  const state =
    normalizeCashuTokenState(row.state) ?? CASHU_TOKEN_STATE_ACCEPTED;
  return new LegacyTokenRow({
    id: row.id,
    originalTokenText:
      parseTokenText(row.originalTokenText) ??
      parseTokenText(row.rawToken) ??
      tokenText,
    tokenText,
    state,
    error:
      state === CASHU_TOKEN_STATE_ERROR ? toPortableErrorText(row.error) : null,
    createdAt: UnixSeconds.make(
      Math.max(1, Math.floor(Date.parse(row.createdAt) / 1000)),
    ),
  });
};

const DIRECT = NonEmptyString100.orThrow("direct");
const LEGACY_METHODS: Record<string, string> = {
  contacts: "cashu_chat",
  lightning: "lightning_invoice",
};

interface TableIngestCount {
  readonly scope: string;
  readonly table: string;
  readonly ingested: number;
  readonly skipped: number;
}

export interface LaneMigrationReport {
  readonly counts: ReadonlyArray<TableIngestCount>;
}

const visibleRows = <R extends LegacyRow>(
  rows: ReadonlyArray<R>,
  legacyOwnerIds: ReadonlySet<string>,
): ReadonlyArray<R> =>
  coalesceById(
    rows
      .filter((row) => legacyOwnerIds.has(row.ownerId))
      // Evolu leaves `updatedAt` null until an update.
      .map((row) => ({ ...row, updatedAt: row.updatedAt ?? row.createdAt })),
  );

const nonNull = <A>(values: ReadonlyArray<A | null>): ReadonlyArray<A> =>
  values.filter((v): v is A => v !== null);

export const runLaneToShardMigration = ({
  store,
  snapshot,
  legacyOwnerIds,
  ingestLegacyTokens,
  alreadyIngested,
}: {
  readonly store: LinkyStore;
  readonly snapshot: LegacyLaneSnapshot;
  readonly legacyOwnerIds: ReadonlySet<string>;
  readonly alreadyIngested: boolean;
  readonly ingestLegacyTokens: (
    rows: ReadonlyArray<LegacyTokenRow>,
  ) => Promise<void>;
}): Promise<LaneMigrationReport> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const counts: TableIngestCount[] = [];
      const ingest = <Scope extends LinkyScope, T extends TableOf<Scope>>(
        scope: Scope,
        table: T,
        candidates: ReadonlyArray<Row<LinkyDbSchema[T]> | null>,
      ) => {
        if (alreadyIngested && keepNewest(linkyScopes[scope]) !== Infinity)
          return Effect.void;
        const rows = nonNull(candidates);
        return Effect.map(store.ingest(scope, table, rows), ({ ingested }) => {
          counts.push({
            scope,
            table,
            ingested,
            skipped: candidates.length - rows.length,
          });
        });
      };

      const contacts = visibleRows(snapshot.contacts, legacyOwnerIds);
      const messages = visibleRows(snapshot.messages, legacyOwnerIds);
      const reactions = visibleRows(snapshot.reactions, legacyOwnerIds);
      const contactById = new Map(contacts.map((c) => [c.id, c]));

      yield* ingest(
        "contacts",
        "contact",
        contacts.map((c) => toShardRow("contact", c)),
      );

      const convSources = new Map<ContactId, ShardRowInput>();
      for (const c of contacts) {
        if (
          c.archivedAtSec !== null ||
          c.chatLastSeenAtSec !== null ||
          c.chatPeerSeenSinceSec !== null ||
          c.chatPeerSeenAtSec !== null
        )
          convSources.set(c.id, c);
      }
      for (const m of messages) {
        if (m.contactId !== null && !convSources.has(m.contactId))
          convSources.set(m.contactId, contactById.get(m.contactId) ?? m);
      }
      yield* ingest(
        "messages",
        "conversation",
        [...convSources].map(([contactId, source]) => {
          const c = contactById.get(contactId);
          return toShardRow("conversation", {
            ...source,
            id: directConversationIdFor(contactId),
            kind: DIRECT,
            contactId,
            archivedAtSec: c?.archivedAtSec ?? null,
            lastSeenAtSec: c?.chatLastSeenAtSec ?? null,
            peerSeenSinceSec: c?.chatPeerSeenSinceSec ?? null,
            peerSeenAtSec: c?.chatPeerSeenAtSec ?? null,
          });
        }),
      );
      yield* ingest(
        "messages",
        "message",
        messages.map((m) =>
          m.contactId === null
            ? null
            : toShardRow("message", {
                ...m,
                conversationId: directConversationIdFor(m.contactId),
              }),
        ),
      );
      const contactByRumorId = new Map(
        messages.flatMap((m) =>
          m.rumorId === null || m.contactId === null
            ? []
            : [[m.rumorId, m.contactId] as const],
        ),
      );
      yield* ingest(
        "messages",
        "reaction",
        reactions.map((r) => {
          const contactId =
            r.messageId === null
              ? undefined
              : contactByRumorId.get(r.messageId);
          return contactId === undefined
            ? null
            : toShardRow("reaction", {
                ...r,
                conversationId: directConversationIdFor(contactId),
              });
        }),
      );

      yield* ingest(
        "cashu",
        "cashuProof",
        visibleRows(snapshot.proofs, legacyOwnerIds).map((p) =>
          toShardRow("cashuProof", p),
        ),
      );
      yield* ingest(
        "cashu",
        "cashuOperation",
        visibleRows(snapshot.operations, legacyOwnerIds).map((o) =>
          toShardRow("cashuOperation", o),
        ),
      );
      const tokens = visibleRows(snapshot.tokens, legacyOwnerIds);
      const legacyTokenRows = nonNull(tokens.map(toLegacyTokenRow));
      if (legacyTokenRows.length > 0)
        yield* Effect.promise(() => ingestLegacyTokens(legacyTokenRows));
      counts.push({
        scope: "cashu",
        table: "cashuToken",
        ingested: legacyTokenRows.length,
        skipped: tokens.length - legacyTokenRows.length,
      });

      yield* ingest(
        "transactions",
        "transaction",
        visibleRows(snapshot.transactions, legacyOwnerIds).map((t) =>
          toShardRow("transaction", {
            ...t,
            method:
              t.method ??
              (t.category ? (LEGACY_METHODS[t.category] ?? null) : null),
          }),
        ),
      );

      const newestIdentity = visibleRows(snapshot.identities, legacyOwnerIds)
        .filter((id) => id.isDeleted !== 1)
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      yield* ingest(
        "identity",
        "nostrIdentity",
        newestIdentity
          ? [
              toShardRow("nostrIdentity", {
                ...newestIdentity,
                id: activeNostrIdentityId,
              }),
            ]
          : [],
      );

      const ownerMeta = visibleRows(snapshot.ownerMeta, legacyOwnerIds);
      const settings: Array<Row<LinkyDbSchema["setting"]> | null> = [];
      const dismissedTutorial = ownerMeta.find(
        (r) => r.scope === "onboardingTutorial" && r.value === "dismissed",
      );
      if (dismissedTutorial)
        settings.push(
          toShardRow("setting", {
            ...dismissedTutorial,
            id: settingIdFor("onboardingTutorial"),
            key: "onboardingTutorial",
            value: "dismissed",
          }),
        );
      const defaultMint = ownerMeta.find(
        (r) => r.scope === "defaultMint" && r.value !== null,
      );
      if (defaultMint)
        settings.push(
          toShardRow("setting", {
            ...defaultMint,
            id: settingIdFor("defaultMint"),
            key: "defaultMint",
          }),
        );
      yield* ingest("meta", "setting", settings);

      return { counts };
    }),
  );
