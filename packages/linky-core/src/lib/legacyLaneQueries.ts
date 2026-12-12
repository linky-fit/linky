// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import * as Evolu from "@evolu/common";
import { NonEmptyString100 } from "@linky-fit/linksync";
import { LinkyEvoluSchema, type LinkyEvolu } from "@linky-fit/linksync/evolu";
import { rawQuery } from "../react/settings/evolu";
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
export const createLegacyChangeCountQuery = (
  ids: ReadonlyArray<Evolu.OwnerId>,
) => {
  const s = Evolu.kyselySql;
  return rawQuery(
    s<{
      changes: number;
    }>`(select count(*) as changes from evolu_history where "ownerId" in (${s.join(ids.map(Evolu.ownerIdToOwnerIdBytes))}) and "table" in (${s.join(TABLES)}) and not ("table" = 'cashuProof' and "column" in ('state', 'updatedAt')))`,
    "history",
  );
};
export const createLegacyUnspentProofCopiesQuery = (
  ids: ReadonlyArray<Evolu.OwnerId>,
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
          .where("ownerId", "in", ids)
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
> & {
  readonly updatedAt: R["createdAt"];
};
export const loadLegacyRows = async <
  R extends Evolu.Row & {
    readonly createdAt: Evolu.DateIso;
    readonly updatedAt: Evolu.DateIso | null;
  },
>(
  evolu: LinkyEvolu,
  query: Evolu.Query<typeof LinkyEvoluSchema, R>,
): Promise<ReadonlyArray<LegacyRow<R>>> =>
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
