// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import * as Evolu from "@evolu/common";
import { NonEmptyString100 } from "@linky-fit/linksync";
import { type LinkyEvolu, LinkyEvoluSchema } from "@linky-fit/linksync/evolu";
import { rawQuery } from "../react/settings/evolu";

const q = Evolu.createQueryBuilder(LinkyEvoluSchema);

export const ownerMetaAllQuery = q((db) =>
  db.selectFrom("ownerMeta").selectAll(),
);
export const nostrIdentitiesAllQuery = q((db) =>
  db.selectFrom("nostrIdentity").selectAll(),
);
export const cashuTokensAllQuery = q((db) =>
  db.selectFrom("cashuToken").selectAll().orderBy("createdAt", "desc"),
);
export const cashuProofsAllQuery = q((db) =>
  db.selectFrom("cashuProof").selectAll(),
);
export const cashuOperationsAllQuery = q((db) =>
  db.selectFrom("cashuOperation").selectAll(),
);
export const contactsAllQuery = q((db) => db.selectFrom("contact").selectAll());
export const nostrMessagesAllQuery = q((db) =>
  db.selectFrom("nostrMessage").selectAll(),
);
export const nostrReactionsAllQuery = q((db) =>
  db.selectFrom("nostrReaction").selectAll(),
);
export const transactionsAllQuery = q((db) =>
  db.selectFrom("transaction").selectAll(),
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

// Excludes proof state/updatedAt mutations written by migration itself.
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

export const createLegacyUnspentProofCopiesQuery = (
  ownerIds: ReadonlyArray<Evolu.OwnerId>,
) =>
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
          .where("ownerId", "in", ownerIds)
          .where((eb) =>
            eb.or([
              eb("state", "is", null),
              eb("state", "!=", NonEmptyString100.orThrow("spent")),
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
): Promise<ReadonlyArray<LegacyRow<R>>> =>
  (await evolu.loadQuery(query, { cache: false })).map((row) => ({
    ...row,
    updatedAt: row.updatedAt ?? row.createdAt,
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
