import {
  createQueryBuilder,
  idBytesToId,
  IdBytes,
  kyselySql,
  ownerIdBytesToOwnerId,
  OwnerIdBytes,
  type Row,
} from "@evolu/common";
import {
  TimestampBytes,
  timestampBytesToTimestamp,
  type SyncState,
} from "@evolu/common/local-first";
import { linkyScopes, type LinkyStore } from "@linky-fit/linksync";
import {
  isAwaitingFirstHydration,
  LinkyEvoluSchema,
  type LinkyEvolu,
} from "@linky-fit/linksync/evolu";
import {
  isLaneGracePeriodActive,
  isLaneMigrationDoneLocally,
  readIngestedLanesKey,
  readLanesCheckedAtMs,
} from "../lib/laneToShardMigration";
import { OUTBOX_STORAGE_KEY } from "../lib/linkstrConfig";
import type { KeyValuePort } from "../platform/ports";
import { Effect, Option, Schema } from "effect";
import { LINKY_SCOPES } from "./evoluDiagnostics";

/** A column value as the dump shows it: a kept value, a string's or blob's length, or the marker of a secret column. */
export type RedactedCell =
  | null
  | number
  | boolean
  | string
  | { readonly s: number }
  | { readonly b: number };

export const SECRET_CELL = "[secret]";

/** String columns whose values the dump keeps: ids, foreign keys, timestamps and short enums. */
const KEPT_COLUMNS: ReadonlySet<string> = new Set([
  "id",
  "ownerId",
  "createdAt",
  "updatedAt",
  "isDeleted",
  "table",
  "column",
  "conversationId",
  "contactId",
  "messageId",
  "operationId",
  "transferId",
  "listingId",
  "keysetId",
  "ecashSendId",
  "wrapId",
  "rumorId",
  "clientId",
  "replyToId",
  "rootMessageId",
  "editedFromId",
  "payoutTxid",
  "pubkey",
  "peerPubkey",
  "reactorPubkey",
  "authorPubkey",
  "readerPubkey",
  "npub",
  "direction",
  "status",
  "localOnly",
  "isEdited",
  "kind",
  "state",
  "side",
  "unit",
  "rail",
  "intervalUnit",
  "lastRunStatus",
  "role",
  "method",
  "iconKind",
  "category",
  "phase",
  "source",
  "scope",
  "key",
  "currency",
  "closedByHand",
  "mint",
  "mintUrl",
  "sourceMint",
  "timeZone",
]);

/** Columns holding key material or what spends funds; the dump shows neither their value nor its length. */
const SECRET_COLUMNS: Readonly<Record<string, ReadonlySet<string>>> = {
  nostrIdentity: new Set(["nsec"]),
  cashuProof: new Set(["secret", "c", "dleq"]),
  cashuOperation: new Set(["tokenText", "quoteId"]),
  cashuToken: new Set(["token", "originalTokenText", "rawToken"]),
};

const SECRET_NAME =
  /secret|nsec|mnemonic|seed|priv|writekey|encryptionkey|token|proof|quoteid/i;

/** Evolu's local-only tables, such as `_evolu_appOwner`, hold owner secrets and never sync. */
const isLocalOnlyTable = (table: string): boolean => table.startsWith("_");

export const isSecretColumn = (table: string, column: string): boolean =>
  column !== "id" &&
  (isLocalOnlyTable(table) ||
    SECRET_COLUMNS[table]?.has(column) === true ||
    SECRET_NAME.test(column));

/** Applies the dump's redaction rules to one stored value of `table.column`. */
export const redactCell = (
  table: string,
  column: string,
  value: unknown,
): RedactedCell => {
  if (isSecretColumn(table, column)) return SECRET_CELL;
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Uint8Array) return { b: value.byteLength };
  if (typeof value === "string")
    return KEPT_COLUMNS.has(column) ? value : { s: value.length };
  return { s: String(value).length };
};

type DbRow = Row;

const ownerOf = (value: unknown): string | null =>
  OwnerIdBytes.is(value)
    ? ownerIdBytesToOwnerId(value)
    : typeof value === "string"
      ? value
      : null;

/** An Evolu timestamp as `<ISO time>#<counter>`, so dumps read and sort by time. */
const timestampOf = (value: unknown): string | null => {
  if (!TimestampBytes.is(value)) return null;
  const { millis, counter } = timestampBytesToTimestamp(value);
  return `${new Date(millis).toISOString()}#${counter}`;
};

const numberOf = (value: unknown): number =>
  typeof value === "number" ? value : Number(value ?? 0);

const HISTORY_COLUMNS = [
  "owner",
  "table",
  "id",
  "column",
  "timestamp",
  "value",
  "reason",
  "origin",
  "quarantinedAt",
] as const;

export type RedactedHistoryRow = Readonly<
  Record<(typeof HISTORY_COLUMNS)[number], RedactedCell>
>;

/**
 * One `evolu_history` or `evolu_message_quarantine` row: owner, table, row id
 * and column as they are, the value by the rules of the column it belongs to.
 */
export const redactHistoryRow = (row: DbRow): RedactedHistoryRow => {
  const table = typeof row.table === "string" ? row.table : "";
  const column = typeof row.column === "string" ? row.column : "";
  const quarantine = (field: string) =>
    redactCell("evolu_message_quarantine", field, row[field]);
  return {
    owner: ownerOf(row.ownerId),
    table,
    id: IdBytes.is(row.id) ? idBytesToId(row.id) : redactCell("", "id", row.id),
    column,
    timestamp: timestampOf(row.timestamp),
    value: redactCell(table, column, row.value),
    reason: quarantine("reason"),
    origin: quarantine("origin"),
    quarantinedAt: quarantine("quarantinedAt"),
  };
};

const createQuery = createQueryBuilder(LinkyEvoluSchema);

type Sql = ReturnType<typeof kyselySql<DbRow>>;

const PAGE = 2_000;

const isEvoluTable = (table: string): boolean => table.startsWith("evolu_");

/** The rows of every scope's shard owners up to one past its active index, labelled `scope#index`. */
const ownerLabels = async (
  store: LinkyStore,
): Promise<ReadonlyMap<string, string>> => {
  const labels = new Map<string, string>([[store.appOwner.id, "app"]]);
  for (const scope of LINKY_SCOPES) {
    if (linkyScopes[scope].owner !== "shard") continue;
    const active = await Effect.runPromise(store.activeIndex(scope));
    const probed = linkyScopes[scope].rotation === null ? active : active + 1;
    for (let index = 0; index <= probed; index += 1)
      labels.set(store.shardOwner(scope, index).id, `${scope}#${index}`);
  }
  return labels;
};

const syncStateOf = (
  state: SyncState | null,
  name: string,
  labelOf: (owner: string) => string,
) => {
  if (state === null) return null;
  const relayOf = new Map(state.transports.map((t) => [t.id, t.label]));
  const tenant = state.tenants.find((t) => t.name === name);
  return {
    transports: state.transports.map(({ label, connection }) => ({
      relay: label,
      connection: connection.type,
      openedAt: connection.type === "Connecting" ? null : connection.openedAt,
      error:
        connection.type === "Connecting"
          ? null
          : (connection.error?.type ?? null),
    })),
    tenant:
      tenant === undefined
        ? null
        : tenant.type === "Refused"
          ? { refused: tenant.error.type }
          : tenant.owners.map((owner) => ({
              owner: owner.ownerId,
              label: labelOf(owner.ownerId),
              type: owner.type,
              routes:
                owner.type === "Writable"
                  ? owner.routes.map((route) => ({
                      relay:
                        relayOf.get(route.transportId) ?? route.transportId,
                      type: route.type,
                      completeAt: route.completeAt,
                      lastSentAt: route.lastSentAt,
                      lastReceivedAt: route.lastReceivedAt,
                      failure:
                        route.type === "Pending"
                          ? (route.failure?.type ?? null)
                          : null,
                      skipped:
                        route.type === "Complete"
                          ? null
                          : (route.skippedError?.type ?? null),
                    }))
                  : [],
            })),
  };
};

/** The outbox's persisted jobs, counted without reading any job. */
const OutboxJobs = Schema.fromJsonString(Schema.Array(Schema.Unknown));

/**
 * What the device keeps beside the database and decides its boot: retention
 * per forgettable scope, the restore marker, the lane-migration flags and the
 * outbox's size. No outbox job is read.
 */
const deviceStateOf = (
  kv: KeyValuePort,
  appOwner: LinkyStore["appOwner"]["id"],
) => {
  const outbox = kv.getItem(OUTBOX_STORAGE_KEY);
  return {
    retainedFrom: Object.fromEntries(
      LINKY_SCOPES.flatMap((scope) => {
        const policy = linkyScopes[scope];
        if (policy.owner !== "shard" || policy.forget === "never") return [];
        const stored = kv.getItem(
          `linky.shards.retainedFrom.${appOwner}.${scope}`,
        );
        return [[scope, stored === null ? null : Number(stored)]];
      }),
    ),
    awaitingFirstHydration: isAwaitingFirstHydration(kv, appOwner),
    laneMigration: {
      doneLocally: isLaneMigrationDoneLocally(kv),
      gracePeriodActive: isLaneGracePeriodActive(Date.now()),
      ingestedKey: readIngestedLanesKey(kv),
      checkedAtMs: readLanesCheckedAtMs(kv),
    },
    outbox: {
      bytes: outbox?.length ?? 0,
      jobs:
        outbox === null
          ? 0
          : Option.match(Schema.decodeUnknownOption(OutboxJobs)(outbox), {
              onNone: () => null,
              onSome: (jobs) => jobs.length,
            }),
    },
  };
};

/**
 * Describes everything the device's Evolu database holds: its schema and
 * size, counts and value bytes per table, owner and shard, the configured
 * owners, relays and sync state, and every row with the values redacted by
 * `redactCell`. `evolu_timestamp` is summarized per owner, not listed.
 */
export const dumpEvoluDatabase = async ({
  evolu,
  store,
  syncState,
  relayUrls,
  kv,
}: {
  readonly kv: KeyValuePort;
  readonly evolu: LinkyEvolu;
  readonly store: LinkyStore;
  readonly syncState: SyncState | null;
  readonly relayUrls: ReadonlyArray<string>;
}) => {
  const select = (subquery: Sql): Promise<ReadonlyArray<DbRow>> =>
    evolu.loadQuery(
      createQuery((db) => db.selectFrom(subquery.as("dump")).selectAll()),
      { cache: false },
    );

  const labels = await ownerLabels(store);
  const labelOf = (owner: string) => labels.get(owner) ?? "unlabeled";
  const withLabel = (row: DbRow) => {
    const owner = ownerOf(row.owner);
    return { ...row, owner, label: owner === null ? null : labelOf(owner) };
  };

  const schema = await select(
    kyselySql<DbRow>`(select "type", "name", "tbl_name" as "tableName", "sql" from sqlite_master order by "type", "name")`,
  );
  const [pages] = await select(
    kyselySql<DbRow>`(select (select page_count from pragma_page_count()) as "pageCount", (select page_size from pragma_page_size()) as "pageSize", (select freelist_count from pragma_freelist_count()) as "freelistCount")`,
  );
  // Most SQLite builds lack the dbstat table; the dump then has only value bytes.
  const dbstat = await select(
    kyselySql<DbRow>`(select "name", count(*) as "pages", sum("pgsize") as "bytes" from dbstat group by "name" order by "bytes" desc)`,
  ).catch(() => null);

  const tableNames = schema.flatMap((row) =>
    row.type === "table" && typeof row.name === "string" ? [row.name] : [],
  );
  const tables = [];
  const rows: Record<
    string,
    {
      readonly columns: ReadonlyArray<string>;
      readonly rows: ReadonlyArray<ReadonlyArray<RedactedCell>>;
    }
  > = {};
  for (const table of tableNames) {
    const columns = (
      await select(
        kyselySql<DbRow>`(select "name" from pragma_table_info(${table}))`,
      )
    ).flatMap((row) => (typeof row.name === "string" ? [row.name] : []));
    const valueBytes = kyselySql.join(
      columns.map(
        (column) => kyselySql`coalesce(length(${kyselySql.ref(column)}), 0)`,
      ),
      kyselySql` + `,
    );
    const isApp = columns.includes("ownerId") && !isEvoluTable(table);
    const [totals] = await select(
      kyselySql<DbRow>`(select count(*) as "rows", sum(${valueBytes}) as "valueBytes" from ${kyselySql.table(table)})`,
    );
    const perOwner = isApp
      ? (
          await select(
            kyselySql<DbRow>`(select "ownerId" as "owner", count(*) as "rows", sum("isDeleted" = 1) as "deleted", sum(${valueBytes}) as "valueBytes", min("createdAt") as "oldestCreatedAt", max("updatedAt") as "newestUpdatedAt" from ${kyselySql.table(table)} group by "ownerId")`,
          )
        ).map(withLabel)
      : null;
    tables.push({
      name: table,
      kind: isLocalOnlyTable(table) ? "localOnly" : isApp ? "app" : "evolu",
      columns,
      rows: numberOf(totals?.rows),
      valueBytes: numberOf(totals?.valueBytes),
      perOwner,
    });
    if (isApp) {
      const listed: Array<ReadonlyArray<RedactedCell>> = [];
      for (let offset = 0; ; offset += PAGE) {
        const page = await select(
          kyselySql<DbRow>`(select * from ${kyselySql.table(table)} order by "ownerId", "id" limit ${PAGE} offset ${offset})`,
        );
        for (const row of page)
          listed.push(
            columns.map((column) => redactCell(table, column, row[column])),
          );
        if (page.length < PAGE) break;
      }
      rows[table] = { columns, rows: listed };
    }
  }

  const listHistory = async (
    table: "evolu_history" | "evolu_message_quarantine",
  ) => {
    const listed: Array<ReadonlyArray<RedactedCell>> = [];
    for (let after = 0; ; ) {
      const page = await select(
        kyselySql<DbRow>`(select rowid as "rid", * from ${kyselySql.table(table)} where rowid > ${after} order by rowid limit ${PAGE})`,
      );
      for (const row of page) {
        const redacted = redactHistoryRow(row);
        listed.push(HISTORY_COLUMNS.map((column) => redacted[column]));
      }
      const last = page.at(-1);
      if (page.length < PAGE || last === undefined) break;
      after = numberOf(last.rid);
    }
    return { columns: HISTORY_COLUMNS, rows: listed };
  };

  const historyPerOwnerTable = (
    await select(
      kyselySql<DbRow>`(select "ownerId" as "owner", "table", count(*) as "rows", count(distinct "timestamp") as "mutations", sum(length("value")) as "valueBytes", min("timestamp") as "oldest", max("timestamp") as "newest" from evolu_history group by "ownerId", "table")`,
    )
  ).map((row) => ({
    ...withLabel(row),
    oldest: timestampOf(row.oldest),
    newest: timestampOf(row.newest),
  }));
  const historyPerOwner = (
    await select(
      kyselySql<DbRow>`(select "ownerId" as "owner", count(*) as "rows", count(distinct "timestamp") as "mutations", sum(length("value")) as "valueBytes", min("timestamp") as "oldest", max("timestamp") as "newest" from evolu_history group by "ownerId")`,
    )
  ).map((row) => ({
    ...withLabel(row),
    oldest: timestampOf(row.oldest),
    newest: timestampOf(row.newest),
  }));
  const timestampsPerOwner = (
    await select(
      kyselySql<DbRow>`(select "ownerId" as "owner", count(*) as "rows", min("t") as "oldest", max("t") as "newest" from evolu_timestamp group by "ownerId")`,
    )
  ).map((row) => ({
    ...withLabel(row),
    oldest: timestampOf(row.oldest),
    newest: timestampOf(row.newest),
  }));
  const usage = (
    await select(
      kyselySql<DbRow>`(select "ownerId" as "owner", "storedBytes", "firstTimestamp", "lastTimestamp" from evolu_usage)`,
    )
  ).map((row) => ({
    ...withLabel(row),
    storedBytes: numberOf(row.storedBytes),
    firstTimestamp: timestampOf(row.firstTimestamp),
    lastTimestamp: timestampOf(row.lastTimestamp),
  }));
  const [version] = await select(
    kyselySql<DbRow>`(select "dbVersion" from evolu_version)`,
  );
  const [config] = await select(
    kyselySql<DbRow>`(select "clock" from evolu_config)`,
  );

  const shards = [];
  for (const scope of LINKY_SCOPES)
    shards.push({
      scope,
      activeIndex: await Effect.runPromise(store.activeIndex(scope)),
      visible: (await Effect.runPromise(store.visibleShards(scope))).map(
        ({ index, owner }) => ({ index, owner: owner.id }),
      ),
    });
  const pageCount = numberOf(pages?.pageCount);
  const pageSize = numberOf(pages?.pageSize);

  return {
    database: {
      name: evolu.name,
      dbVersion: version?.dbVersion ?? null,
      clock: timestampOf(config?.clock),
      pageCount,
      pageSize,
      freelistCount: numberOf(pages?.freelistCount),
      fileBytes: pageCount * pageSize,
      dbstat,
    },
    schema,
    config: {
      appOwner: store.appOwner.id,
      relays: relayUrls,
      hydrated: await Effect.runPromise(store.hydrated),
      subscribedOwners: store.subscribedOwners().map((owner) => ({
        owner,
        label: labelOf(owner),
      })),
      shards,
    },
    owners: Object.fromEntries(labels),
    deviceState: deviceStateOf(kv, store.appOwner.id),
    syncState: syncStateOf(syncState, evolu.name, labelOf),
    tables,
    history: {
      perOwner: historyPerOwner,
      perOwnerTable: historyPerOwnerTable,
    },
    timestamps: { perOwner: timestampsPerOwner },
    usage,
    rows: {
      ...rows,
      evolu_history: await listHistory("evolu_history"),
      evolu_message_quarantine: await listHistory("evolu_message_quarantine"),
    },
  };
};
