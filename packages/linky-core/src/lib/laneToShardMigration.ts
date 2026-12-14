// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
//
// Copies every visible row of the old Evolu owner lanes (one BIP-85 AppOwner
// per scope and index, plus the app owner itself for nsec-only logins and
// pre-lane rows) into the active shard of its scope through the linksync
// store's legacy ingest, which is idempotent by id and keeps the newer copy.
// A contact keeps its archive state; its chat state, the archive included for
// older app versions, becomes a `conversation` row, messages and reactions
// point at that conversation, `cashuToken` rows go through linkshu's legacy
// ingest, and transactions lose their deprecated columns.
//
// The same routine is the mixed-version grace period: an older app version
// keeps writing to the lanes, so inside the grace period it re-runs over the
// rows the device holds whenever the lanes' change count in `evolu_history`
// moved since the last run. A count, not a watermark: a row that syncs in
// late carries an old timestamp, so a watermark would skip it.
//
// It writes no shard pointer and no cutoff: a restored device runs it before
// the app owner syncs, and Evolu's last-writer-wins would let that write
// replace the account's real values on every device.
//
// Once a relay holds the message and transaction shards it wrote, it records
// the change count it ingested in the synced `legacyLaneChanges` setting. A device whose lanes hold no more changes than
// that leaves the forgettable scopes alone: it sees only their newest shards,
// so rows an earlier ingest put in older shards would look missing, be copied
// again and rotate the shared pointer on every restore.
//
// This module is the only caller of the old lane derivation.

import {
  activeNostrIdentityId,
  laneOwnerFromMnemonic,
  directConversationIdFor,
  keepNewest,
  linkyScopes,
  linkyTableColumns,
  NonEmptyString100,
  settingIdFor,
  type Columns,
  type ContactId,
  type LinkyDbSchema,
  type LinkyScope,
  type LinkyStore,
  type LinkyTable,
  type Row,
  type Owner,
  type SystemColumns,
  type TableOf,
} from "@linky-fit/linksync";
import type { LegacyTokenRow } from "@linky-fit/linkshu";
import { Effect } from "effect";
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
import {
  deriveEvoluOwnerMnemonicsFromSlip39,
  type EvoluOwnerMnemonicRequest,
} from "../utils/slip39Nostr";
import { toLegacyTokenRow } from "./legacyTokenRow";
import { readRowOwnerId } from "./rowOwnerId";

export const LANE_MIGRATION_DONE_STORAGE_KEY = "linky.laneMigration.done.v1";
/** Release 26.9.18, the first production release carrying the migration. */
export const LANE_MIGRATION_RELEASED_AT_MS = Date.UTC(2026, 8, 19);
/** Extending is safe; shortening strands rows on devices that have not migrated yet. */
export const LANE_MIGRATION_GRACE_PERIOD_MS = 180 * 24 * 60 * 60 * 1000;

export const LEGACY_LANE_SCOPES = [
  "contacts",
  "cashu",
  "messages",
  "transactions",
] as const;
export type LegacyLaneScope = (typeof LEGACY_LANE_SCOPES)[number];
export type LegacyLaneIndexes = Readonly<Record<LegacyLaneScope, number>>;

/**
 * localStorage mirrors the old lane code kept per scope. Nothing reads them
 * any more; logout clears them so an old install leaves nothing behind.
 */
const LEGACY_LANE_STORAGE_KEYS = [
  "linky.evolu.contacts_owner_index.v1",
  "linky.evolu.cashu_owner_index.v1",
  "linky.evolu.messages_owner_index.v1",
  "linky.evolu.transactions_owner_index.v1",
  "linky.evolu.messages_owner_baseline_count.v1",
  "linky.evolu.messages_owner_last_rotated_at_ms.v1",
];

export const clearLegacyLaneStorage = (kv: KeyValuePort): void => {
  for (const key of LEGACY_LANE_STORAGE_KEYS) kv.removeItem(key);
};

export const isLaneMigrationDoneLocally = (kv: KeyValuePort): boolean =>
  kv.getItem(LANE_MIGRATION_DONE_STORAGE_KEY) === "1";

export const markLaneMigrationDoneLocally = (kv: KeyValuePort): void =>
  kv.setItem(LANE_MIGRATION_DONE_STORAGE_KEY, "1");

export const LANES_INGESTED_STORAGE_KEY = "linky.laneMigration.ingested.v1";

/** The lanes read and how many changes they held, so an ingest repeats only after a change. */
export const laneIngestKey = (
  ownerIds: ReadonlyArray<string>,
  changes: number,
): string => JSON.stringify([[...ownerIds].sort(), changes]);

export const readIngestedLanesKey = (kv: KeyValuePort): string | null =>
  kv.getItem(LANES_INGESTED_STORAGE_KEY);

export const markLanesIngested = (kv: KeyValuePort, key: string): void =>
  kv.setItem(LANES_INGESTED_STORAGE_KEY, key);

export const LANES_CHECKED_AT_STORAGE_KEY = "linky.laneMigration.checkedAt.v1";
/**
 * How often a returning device derives, syncs and watches the lanes in the
 * grace period. Late lane rows still arrive within it: any device's check or
 * a restore ingests what the account's recorded count does not cover.
 */
export const LANE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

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
  nowMs < LANE_MIGRATION_RELEASED_AT_MS + LANE_MIGRATION_GRACE_PERIOD_MS;

/**
 * The old pointer value: JSON `{ index, ... }` from later versions, or the
 * plain `"<scope>-N"` the first ones wrote. Anything else reads as no pointer.
 */
export const legacyPointerIndex = (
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

/** The active lane index per scope as the synced `ownerMeta` pointers say; 0 without one. */
export const readLegacyLaneIndexes = (
  ownerMetaRows: ReadonlyArray<OwnerMetaRow>,
  metaOwnerId: string,
): LegacyLaneIndexes => {
  const indexes = { contacts: 0, cashu: 0, messages: 0, transactions: 0 };
  for (const scope of LEGACY_LANE_SCOPES) {
    const synced = ownerMetaRows
      .filter(
        (row) =>
          readRowOwnerId(row) === metaOwnerId &&
          row.scope === scope &&
          row.isDeleted !== 1,
      )
      .map((row) => legacyPointerIndex(row.value, scope) ?? 0);
    indexes[scope] = Math.max(0, ...synced);
  }
  return indexes;
};

const yieldMacrotask = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** The identity owner and every lane 0..index of every rotating scope. */
export const deriveLegacyLaneOwners = async (
  slip39Seed: string,
  indexes: LegacyLaneIndexes,
): Promise<ReadonlyArray<Owner>> => {
  const requests: ReadonlyArray<EvoluOwnerMnemonicRequest> = [
    { role: "identity", index: 0 },
    ...LEGACY_LANE_SCOPES.flatMap((scope) =>
      Array.from({ length: indexes[scope] + 1 }, (_, index) => ({
        role: scope,
        index,
      })),
    ),
  ];
  const owners: Owner[] = [];
  for (let i = 0; i < requests.length; i += 1) {
    // Derive one legacy lane per turn: on Hermes each BIP-85 + PBKDF2 lane
    // takes ~200 ms, so batching all 5 freezes boot for over a second.
    if (i > 0) await yieldMacrotask();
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
/** Any legacy row with extra columns the target table may or may not have. */
type ShardRowInput = SystemColumns & Readonly<Record<string, unknown>>;

const SYSTEM_COLUMNS = ["ownerId", "createdAt", "updatedAt", "isDeleted"];

/** Columns a shard row must carry for Evolu to accept the upsert; a synced legacy row can still be missing them. */
const REQUIRED_COLUMNS: {
  readonly [T in LinkyTable]: ReadonlyArray<keyof LinkyDbSchema[T] & string>;
} = {
  shardPointer: ["scope", "index"],
  setting: ["key", "value"],
  nostrIdentity: ["nsec"],
  contact: [],
  hiddenListing: ["authorPubkey", "listingId"],
  pinnedListing: ["authorPubkey", "listingId"],
  pinnedConversation: ["peers"],
  peerListings: ["readerPubkey", "authorPubkey", "document", "publishedAtSec"],
  conversation: ["kind"],
  groupMessage: ["rumorId", "members", "author", "sentAtSec"],
  message: ["conversationId", "direction", "content", "wrapId", "createdAtSec"],
  reaction: [
    "conversationId",
    "messageId",
    "reactorPubkey",
    "emoji",
    "createdAtSec",
    "wrapId",
  ],
  unknownSenderMessage: [
    "peerPubkey",
    "direction",
    "content",
    "wrapId",
    "createdAtSec",
  ],
  cashuProof: ["mint", "unit", "keysetId", "amount", "secret", "c", "state"],
  cashuOperation: ["kind", "status", "mint", "unit", "amount", "createdAtSec"],
  transaction: ["createdAtSec", "direction", "status"],
  // Never ingested from a lane: no legacy version wrote listings or recurring payments.
  listing: ["createdAtSec", "side", "title", "amount", "currency", "unit"],
  recurringPayment: [
    "createdAtSec",
    "contactId",
    "amount",
    "unit",
    "intervalUnit",
    "intervalCount",
    "anchorAtSec",
    "mintUrl",
    "rail",
    "progress",
  ],
  // Never ingested from a lane: no legacy version wrote on-chain transfers.
  onchainTransfer: [
    "createdAtSec",
    "role",
    "peerPubkey",
    "direction",
    "amount",
    "feeBasisPoints",
  ],
  onchainTransferMessage: ["rumorId", "peerPubkey", "content", "sentAtSec"],
};

// The overload types the picked row against the package schema; the
// implementation keeps only that table's columns and rejects a row missing a
// required one, which is the guard Evolu would otherwise apply at write time.
function toShardRow<T extends LinkyTable>(
  table: T,
  row: ShardRowInput,
): Row<LinkyDbSchema[T]> | null;
function toShardRow(
  table: LinkyTable,
  row: ShardRowInput,
): Row<Columns> | null {
  const picked = Object.fromEntries(
    linkyTableColumns[table].map((column) => [
      column,
      Reflect.get(row, column) ?? null,
    ]),
  );
  const id = picked.id;
  if (typeof id !== "string" || !id) return null;
  if (REQUIRED_COLUMNS[table].some((column) => picked[column] === null))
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

/**
 * One row per id across the lanes. Two lanes can hold the same id (a proof
 * ingested on two devices, or a phantom row holding only patched columns),
 * so copies fold oldest to newest: a newer copy overrides the columns it
 * carries and leaves the rest, and the newest copy decides `isDeleted`.
 */
function coalesceById<R extends LegacyRow>(
  rows: ReadonlyArray<R>,
): ReadonlyArray<R>;
function coalesceById(
  rows: ReadonlyArray<LegacyRow>,
): ReadonlyArray<LegacyRow> {
  const byId = new Map<string, LegacyRow>();
  const oldestFirst = [...rows].sort((a, b) =>
    a.updatedAt.localeCompare(b.updatedAt),
  );
  for (const row of oldestFirst) {
    const previous = byId.get(row.id);
    if (previous === undefined) {
      byId.set(row.id, row);
      continue;
    }
    const merged: Record<string, unknown> = { ...previous };
    for (const [column, value] of Object.entries(row)) {
      if (value !== null || SYSTEM_COLUMNS.includes(column))
        merged[column] = value;
    }
    byId.set(row.id, {
      ...merged,
      id: row.id,
      ownerId: row.ownerId,
      createdAt: previous.createdAt,
      updatedAt: row.updatedAt,
      isDeleted: row.isDeleted,
    });
  }
  return [...byId.values()];
}

const DIRECT = NonEmptyString100.orThrow("direct");

const hasChatState = (contact: LegacyContactRow): boolean =>
  contact.archivedAtSec !== null ||
  contact.chatLastSeenAtSec !== null ||
  contact.chatPeerSeenSinceSec !== null ||
  contact.chatPeerSeenAtSec !== null;

/** The direct conversation a contact's chat columns describe; a bare one when only messages exist. */
const conversationOf = (
  contactId: ContactId,
  source: ShardRowInput,
  contact: LegacyContactRow | null,
): Row<LinkyDbSchema["conversation"]> | null =>
  toShardRow("conversation", {
    ...source,
    id: directConversationIdFor(contactId),
    kind: DIRECT,
    contactId,
    archivedAtSec: contact?.archivedAtSec ?? null,
    lastSeenAtSec: contact?.chatLastSeenAtSec ?? null,
    peerSeenSinceSec: contact?.chatPeerSeenSinceSec ?? null,
    peerSeenAtSec: contact?.chatPeerSeenAtSec ?? null,
  });

/** Old rows carried a category instead of a method; the migration fills the method the category implies. */
const methodFromLegacyCategory = (category: string | null): string | null => {
  if (category === "contacts") return "cashu_chat";
  if (category === "lightning") return "lightning_invoice";
  return null;
};

export interface TableIngestCount {
  readonly scope: string;
  readonly table: string;
  readonly ingested: number;
  /** Rows that could not become a shard row (a required column missing, a reaction without its message). */
  readonly skipped: number;
}

export interface LaneMigrationReport {
  readonly counts: ReadonlyArray<TableIngestCount>;
}

export interface LaneMigrationInput {
  readonly store: LinkyStore;
  readonly snapshot: LegacyLaneSnapshot;
  /** The owners whose rows are legacy: the derived lanes plus the app owner. */
  readonly legacyOwnerIds: ReadonlySet<string>;
  /**
   * The account records an ingest of at least as many lane changes as this
   * device holds, so the scopes it sees only partly (messages, transactions)
   * are skipped; the scopes it sees whole are still compared row by row.
   */
  readonly alreadyIngested: boolean;
  /** linkshu's `Tokens.ingestLegacyRows` over the shard wallet; called only with rows. */
  readonly ingestLegacyTokens: (
    rows: ReadonlyArray<LegacyTokenRow>,
  ) => Promise<void>;
}

// Evolu stamps `updatedAt` only on update; a row that was only ever upserted
// carries null there at runtime, whatever the row type says.
const withLastChangeTime = <R extends LegacyRow>(row: R): R => ({
  ...row,
  updatedAt: row.updatedAt ?? row.createdAt,
});

const visibleRows = <R extends LegacyRow>(
  rows: ReadonlyArray<R>,
  legacyOwnerIds: ReadonlySet<string>,
): ReadonlyArray<R> =>
  coalesceById(
    rows
      .filter((row) => legacyOwnerIds.has(row.ownerId))
      .map(withLastChangeTime),
  );

const nonNull = <A>(values: ReadonlyArray<A | null>): ReadonlyArray<A> =>
  values.filter((value): value is A => value !== null);

/**
 * Ingests the snapshot into the shards and reports what happened. Safe to
 * run on every boot: rows already in a visible shard with the same or a newer
 * `updatedAt` are left alone.
 */
export const runLaneToShardMigration = ({
  store,
  snapshot,
  legacyOwnerIds,
  ingestLegacyTokens,
  alreadyIngested,
}: LaneMigrationInput): Promise<LaneMigrationReport> =>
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
      const contactById = new Map(
        contacts.map((contact) => [contact.id, contact]),
      );

      yield* ingest(
        "contacts",
        "contact",
        contacts.map((contact) => toShardRow("contact", contact)),
      );

      const conversationSources = new Map<ContactId, ShardRowInput>();
      for (const contact of contacts)
        if (hasChatState(contact)) conversationSources.set(contact.id, contact);
      for (const message of messages)
        if (
          message.contactId !== null &&
          !conversationSources.has(message.contactId)
        )
          conversationSources.set(
            message.contactId,
            contactById.get(message.contactId) ?? message,
          );
      yield* ingest(
        "messages",
        "conversation",
        [...conversationSources].map(([contactId, source]) =>
          conversationOf(contactId, source, contactById.get(contactId) ?? null),
        ),
      );
      yield* ingest(
        "messages",
        "message",
        messages.map((message) =>
          message.contactId === null
            ? null
            : toShardRow("message", {
                ...message,
                conversationId: directConversationIdFor(message.contactId),
              }),
        ),
      );
      const contactByRumorId = new Map(
        messages.flatMap((message) =>
          message.rumorId === null || message.contactId === null
            ? []
            : [[message.rumorId, message.contactId] as const],
        ),
      );
      yield* ingest(
        "messages",
        "reaction",
        reactions.map((reaction) => {
          const contactId =
            reaction.messageId === null
              ? undefined
              : contactByRumorId.get(reaction.messageId);
          return contactId === undefined
            ? null
            : toShardRow("reaction", {
                ...reaction,
                conversationId: directConversationIdFor(contactId),
              });
        }),
      );

      yield* ingest(
        "cashu",
        "cashuProof",
        visibleRows(snapshot.proofs, legacyOwnerIds).map((proof) =>
          toShardRow("cashuProof", proof),
        ),
      );
      yield* ingest(
        "cashu",
        "cashuOperation",
        visibleRows(snapshot.operations, legacyOwnerIds).map((operation) =>
          toShardRow("cashuOperation", operation),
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
        visibleRows(snapshot.transactions, legacyOwnerIds).map((transaction) =>
          toShardRow("transaction", {
            ...transaction,
            method:
              transaction.method ??
              methodFromLegacyCategory(transaction.category),
          }),
        ),
      );

      const newestIdentity = [
        ...visibleRows(snapshot.identities, legacyOwnerIds),
      ]
        .filter((identity) => identity.isDeleted !== 1)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      yield* ingest(
        "identity",
        "nostrIdentity",
        newestIdentity === undefined
          ? []
          : [
              toShardRow("nostrIdentity", {
                ...newestIdentity,
                id: activeNostrIdentityId,
              }),
            ],
      );

      const ownerMeta = visibleRows(snapshot.ownerMeta, legacyOwnerIds);
      const dismissedTutorial = ownerMeta.find(
        (row) =>
          row.scope === "onboardingTutorial" && row.value === "dismissed",
      );
      const defaultMint = ownerMeta.find(
        (row) => row.scope === "defaultMint" && row.value !== null,
      );
      yield* ingest("meta", "setting", [
        ...(dismissedTutorial === undefined
          ? []
          : [
              toShardRow("setting", {
                ...dismissedTutorial,
                id: settingIdFor("onboardingTutorial"),
                key: "onboardingTutorial",
                value: "dismissed",
              }),
            ]),
        ...(defaultMint === undefined
          ? []
          : [
              toShardRow("setting", {
                ...defaultMint,
                id: settingIdFor("defaultMint"),
                key: "defaultMint",
              }),
            ]),
      ]);

      return { counts };
    }),
  );
