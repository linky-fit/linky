export { ContactId, TransactionId } from "@linky-fit/linky-core/lib/evoluIds";
import * as Evolu from "@evolu/common";
import {
  NonEmptyString100,
  type CashuOperationId,
  type CashuProofId,
  type NostrIdentityId,
} from "@linky-fit/linksync";
import {
  awaitDatabaseReady,
  type EvoluRun,
  type LinkyEvolu,
  LinkyEvoluSchema,
  normalizeEvoluRelayUrl,
} from "@linky-fit/linksync/evolu";
import { useCallback } from "react";
import { useDeferredOnlineReady } from "./hooks/useDeferredOnlineReady";
import { writePendingEvoluWipe } from "./utils/storage";
import { reloadAfterWalletWork } from "./utils/pwaUpdate";
import {
  rawQuery,
  useEvoluDatabaseInfoState as useEvoluDatabaseInfoStateOf,
  useEvoluServerProbes as useEvoluServerProbesOf,
  useOpenedEvolu,
} from "@linky-fit/linky-core/react/settings/evolu";

const createQuery = Evolu.createQueryBuilder(LinkyEvoluSchema);

export const normalizeEvoluServerUrl = normalizeEvoluRelayUrl;

export type { CashuTokenId } from "@linky-fit/linksync/evolu";
export type { CashuOperationId, CashuProofId, NostrIdentityId };

/** The database schema, legacy lane tables included; see `LinkyEvoluSchema`. */
export const Schema = LinkyEvoluSchema;

/**
 * Resolves once the database answers an uncached query (which Evolu does only
 * after moving Evolu 7's data in) and rejects promptly if Evolu refuses the
 * database.
 */
export const probeLocalDatabase = (
  evolu: LinkyEvolu,
  run: EvoluRun,
): Promise<void> => awaitDatabaseReady(evolu, run.deps.evoluError);

export const ownerMetaAllQuery = createQuery((db) =>
  db.selectFrom("ownerMeta").selectAll(),
);
export const nostrIdentitiesAllQuery = createQuery((db) =>
  db.selectFrom("nostrIdentity").selectAll(),
);
export const cashuTokensAllQuery = createQuery((db) =>
  db.selectFrom("cashuToken").selectAll().orderBy("createdAt", "desc"),
);
export const cashuProofsAllQuery = createQuery((db) =>
  db.selectFrom("cashuProof").selectAll(),
);

const LEGACY_LANE_TABLES = [
  "contact",
  "nostrMessage",
  "nostrReaction",
  "cashuToken",
  "cashuProof",
  "cashuOperation",
  "transaction",
  "nostrIdentity",
  "ownerMeta",
];

/**
 * How many changes the lanes of `ownerIds` hold; it grows with every lane
 * write, local or synced, however old its timestamp. Proof state changes are
 * left out: the lane migration writes them itself, and the wallet learns a
 * spend from the mint.
 */
export const createLegacyChangeCountQuery = (
  ownerIds: ReadonlyArray<Evolu.OwnerId>,
) => {
  const sql = Evolu.kyselySql;
  const owners = sql.join(ownerIds.map(Evolu.ownerIdToOwnerIdBytes));
  return rawQuery(
    sql<{ changes: number }>`(select count(*) as changes
    from evolu_history
    where "ownerId" in (${owners})
      and "table" in (${sql.join(LEGACY_LANE_TABLES)})
      and not ("table" = 'cashuProof' and "column" in ('state', 'updatedAt')))`,
    "history",
  );
};

/** Every copy, in any owner, of a proof the lanes of `ownerIds` hold unspent. */
export const createLegacyUnspentProofCopiesQuery = (
  ownerIds: ReadonlyArray<Evolu.OwnerId>,
) =>
  createQuery((db) =>
    db
      .selectFrom("cashuProof")
      .select(["id", "ownerId", "state"])
      .where(
        "id",
        "in",
        db
          .selectFrom("cashuProof")
          .select("id")
          .where("ownerId", "in", ownerIds)
          .where((eb) =>
            eb.or([
              eb("state", "is", null),
              eb("state", "!=", NonEmptyString100.orThrow("spent")),
            ]),
          ),
      ),
  );
export const cashuOperationsAllQuery = createQuery((db) =>
  db.selectFrom("cashuOperation").selectAll(),
);
export const contactsAllQuery = createQuery((db) =>
  db.selectFrom("contact").selectAll(),
);
export const nostrMessagesAllQuery = createQuery((db) =>
  db.selectFrom("nostrMessage").selectAll(),
);
export const nostrReactionsAllQuery = createQuery((db) =>
  db.selectFrom("nostrReaction").selectAll(),
);
export const transactionsAllQuery = createQuery((db) =>
  db.selectFrom("transaction").selectAll(),
);
/** A row whose `updatedAt` falls back to `createdAt`, which Evolu leaves null until a later change. */
type LegacyRow<R extends { readonly createdAt: string }> = Omit<
  R,
  "updatedAt"
> & { readonly updatedAt: R["createdAt"] };

/** The rows of a legacy query, read fresh with `updatedAt` always set as the lane migration reads it. */
export const loadLegacyRows = async <
  R extends Evolu.Row & {
    readonly createdAt: Evolu.DateIso;
    readonly updatedAt: Evolu.DateIso | null;
  },
>(
  evolu: LinkyEvolu,
  query: Evolu.Query<typeof LinkyEvoluSchema, R>,
): Promise<ReadonlyArray<LegacyRow<R>>> =>
  (await evolu.loadQuery(query, { cache: false })).map((row) => ({
    ...row,
    updatedAt: row.updatedAt ?? row.createdAt,
  }));

/** A `contact` row with its legacy chat columns; read only by the lane migration. */
export type LegacyContactRow = LegacyRow<typeof contactsAllQuery.Row>;
export type NostrMessageRow = LegacyRow<typeof nostrMessagesAllQuery.Row>;
export type NostrReactionRow = LegacyRow<typeof nostrReactionsAllQuery.Row>;
export type TransactionRow = LegacyRow<typeof transactionsAllQuery.Row>;
export type CashuTokenRow = LegacyRow<typeof cashuTokensAllQuery.Row>;
export type CashuProofRow = LegacyRow<typeof cashuProofsAllQuery.Row>;
export type CashuOperationRow = LegacyRow<typeof cashuOperationsAllQuery.Row>;
export type OwnerMetaRow = LegacyRow<typeof ownerMetaAllQuery.Row>;
export type NostrIdentityRow = LegacyRow<typeof nostrIdentitiesAllQuery.Row>;

export {
  forgetChatShards,
  loadEvoluCurrentData,
  loadEvoluHistoryData,
  retryQuotaSync,
  subscribeEvoluHistoryMutationVersion,
  useEvoluLastError,
  useEvoluServers,
  useLinkyEvolu,
  useOpenedEvolu,
  type EvoluHistoryRow,
} from "@linky-fit/linky-core/react/settings/evolu";

/** The size of the database's main SQLite file in OPFS; 0 when it cannot be read. */
const readOpfsDatabaseBytes = async (evolu: LinkyEvolu): Promise<number> => {
  try {
    const root = await navigator.storage?.getDirectory?.();
    if (!root) return 0;

    const expectedDir = `.${evolu.name}`;

    let totalSize = 0;
    for await (const [name, handle] of root.entries()) {
      if (name === expectedDir && handle.kind === "directory") {
        for await (const [sub, subH] of handle.entries()) {
          if (sub === ".opaque" && subH.kind === "directory") {
            let maxSize = 0;
            for await (const [, fileH] of subH.entries()) {
              if (fileH.kind === "file") {
                const f = await fileH.getFile();
                if (f.size > maxSize) maxSize = f.size;
              }
            }
            totalSize = maxSize; // Take only the largest file (main SQLite)
          }
        }
        break;
      }
    }
    return totalSize;
  } catch {
    return 0;
  }
};

/** Marks a local database wipe for this account on the next boot and reloads once wallet work settles. */
export const useWipeEvoluStorage = (): (() => Promise<void>) => {
  const { evolu, memoryOnly } = useOpenedEvolu();
  return useCallback(async () => {
    if (!memoryOnly && !writePendingEvoluWipe(evolu.appOwner.id)) {
      throw new Error("Could not persist pending local storage wipe");
    }
    reloadAfterWalletWork();
  }, [evolu, memoryOnly]);
};

/** The local database's size and row counts while `enabled`, read again after every change. */
export const useEvoluDatabaseInfoState = (opts?: {
  enabled?: boolean;
  onError?: (err: unknown) => void;
}) =>
  useEvoluDatabaseInfoStateOf({
    ...opts,
    readDatabaseBytes: readOpfsDatabaseBytes,
  });

/** Probes the active Evolu relays every 15 s while `enabled` is true. */
export const useEvoluServerProbes = (opts?: {
  enabled?: boolean;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
}): void =>
  useEvoluServerProbesOf({
    ...opts,
    canRunNetworkWork: useDeferredOnlineReady(),
  });
