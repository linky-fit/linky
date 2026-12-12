import { SQL } from "bun";
import { Schema as S } from "effect";

const [Str, Num] = [S.String, S.Number];
export const ClaimStatus = S.Literals([
  "unpaid",
  "minting",
  "ready",
  "spent",
  "issued_elsewhere",
  "expired",
]);
export type ClaimStatus = typeof ClaimStatus.Type;
export const StoredProof = S.Struct({
  id: Str,
  amount: Num,
  secret: Str,
  C: Str,
});
export type StoredProof = typeof StoredProof.Type;
const ClaimRow = S.Struct({
  mint_url: Str,
  quote_id: Str,
  pubkey: Str,
  amount: Num,
  output_amounts: S.NullOr(S.Array(Num)),
  proofs: S.NullOr(S.Array(StoredProof)),
  status: ClaimStatus,
});
export type ClaimRow = typeof ClaimRow.Type;
export type ClaimKey = Pick<ClaimRow, "mint_url" | "quote_id">;
export type PaidQuote = Pick<
  ClaimRow,
  "mint_url" | "quote_id" | "pubkey" | "amount"
>;

const decClaims = S.decodeUnknownSync(S.Array(ClaimRow));
const decAmounts = S.decodeUnknownSync(
  S.Array(S.Struct({ output_amounts: S.Array(Num) })),
);

export function createDatabase(url: string) {
  const sql = new SQL(url);
  const moveClaim = async (k: ClaimKey, from: ClaimStatus, to: ClaimStatus) =>
    (
      await sql`UPDATE v1_claims SET status = ${to} WHERE mint_url = ${k.mint_url} AND quote_id = ${k.quote_id} AND status = ${from}`
    ).count > 0;
  return {
    sql,
    close: () => sql.close(),
    async migrate() {
      await sql`CREATE TABLE IF NOT EXISTS v1_claims (mint_url TEXT NOT NULL, quote_id TEXT NOT NULL, pubkey TEXT NOT NULL, amount INTEGER NOT NULL, output_amounts JSONB, proofs JSONB, status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (mint_url, quote_id))`;
    },
    claimsWithStatus: async (s: ClaimStatus) =>
      decClaims(
        await sql`SELECT * FROM v1_claims WHERE status = ${s} ORDER BY created_at`,
      ),
    claim: async (k: ClaimKey) =>
      decClaims(
        await sql`SELECT * FROM v1_claims WHERE mint_url = ${k.mint_url} AND quote_id = ${k.quote_id}`,
      )[0],
    readyClaimsOf: async (pk: string, limit: number) =>
      decClaims(
        await sql`SELECT * FROM v1_claims WHERE pubkey = ${pk} AND status = 'ready' ORDER BY created_at LIMIT ${limit}`,
      ),
    insertClaim: async (r: Omit<ClaimRow, "proofs">) =>
      decClaims(
        await sql`INSERT INTO v1_claims (mint_url, quote_id, pubkey, amount, output_amounts, status) VALUES (${r.mint_url}, ${r.quote_id}, ${r.pubkey}, ${r.amount}, ${r.output_amounts}, ${r.status}) ON CONFLICT (mint_url, quote_id) DO NOTHING RETURNING *`,
      )[0],
    moveClaim,
    async fixOutputAmounts(k: ClaimKey, amounts: readonly number[]) {
      const [row] = decAmounts(
        await sql`UPDATE v1_claims SET output_amounts = COALESCE(output_amounts, ${amounts}) WHERE mint_url = ${k.mint_url} AND quote_id = ${k.quote_id} RETURNING output_amounts`,
      );
      if (!row) throw new Error(`claim ${k.quote_id} disappeared`);
      return row.output_amounts;
    },
    deleteUnpaidClaim: async (k: ClaimKey) =>
      void (await sql`DELETE FROM v1_claims WHERE mint_url = ${k.mint_url} AND quote_id = ${k.quote_id} AND status = 'unpaid'`),
    async storeProofs(k: ClaimKey, proofs: readonly StoredProof[]) {
      // Overrides issued_elsewhere when a concurrent caller saw our own mint finish first.
      await sql.begin(async (tx) => {
        await tx`UPDATE v1_claims SET proofs = ${proofs}, status = 'ready' WHERE mint_url = ${k.mint_url} AND quote_id = ${k.quote_id} AND status IN ('minting', 'issued_elsewhere')`;
        await tx`UPDATE mint_quotes SET state = 'ISSUED', paid_at = COALESCE(paid_at, NOW()) WHERE mint_url = ${k.mint_url} AND quote_id = ${k.quote_id} AND state <> 'ISSUED'`;
      });
    },
    async markSpent(keys: readonly ClaimKey[]) {
      for (const k of keys) await moveClaim(k, "ready", "spent");
    },
    unclaimedPaidQuotes: async (limit: number): Promise<PaidQuote[]> =>
      await sql`SELECT q.mint_url, q.quote_id, q.pubkey, q.amount FROM mint_quotes q WHERE q.state = 'PAID' AND q.locked = false AND q.unit = 'sat' AND NOT EXISTS (SELECT 1 FROM v1_claims c WHERE c.mint_url = q.mint_url AND c.quote_id = q.quote_id) ORDER BY q.expires_at LIMIT ${limit}`,
    async user(pk: string) {
      const [u]: { name: string | null; mint_url: string | null }[] =
        await sql`SELECT name, mint_url FROM l_users WHERE pubkey = ${pk}`;
      return u;
    },
    async nameTaken(name: string) {
      const [r]: { taken: boolean }[] =
        await sql`SELECT EXISTS (SELECT 1 FROM l_users WHERE lower(name) = ${name}) AS taken`;
      return r?.taken === true;
    },
    setMint: async (pk: string, mintUrl: string) =>
      void (await sql`INSERT INTO l_users (pubkey, mint_url) VALUES (${pk}, ${mintUrl}) ON CONFLICT (pubkey) DO UPDATE SET mint_url = ${mintUrl}`),
    setName: async (pk: string, name: string, fallbackMint: string) =>
      (
        await sql`INSERT INTO l_users (pubkey, mint_url, name) VALUES (${pk}, ${fallbackMint}, ${name}) ON CONFLICT (pubkey) DO UPDATE SET name = ${name}, mint_url = COALESCE(l_users.mint_url, ${fallbackMint}) WHERE l_users.name IS NULL`
      ).count > 0,
  };
}
export type Database = ReturnType<typeof createDatabase>;
