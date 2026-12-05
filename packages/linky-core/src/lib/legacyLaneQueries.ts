// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import * as Evolu from "@evolu/common";
import { NonEmptyString100 } from "@linky-fit/linksync";
import { type LinkyEvolu, LinkyEvoluSchema } from "@linky-fit/linksync/evolu";
import { rawQuery } from "../react/settings/evolu";

const createQuery = Evolu.createQueryBuilder(LinkyEvoluSchema);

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
