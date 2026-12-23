import type { SQL } from "bun";
import { reconcileClaims } from "./claim";
import type { Database } from "./db";
import type { Minter } from "./minter";

// v3 also writes these tables, including after resolving a name but before returning an invoice.
export async function installRetirementGuards(sql: SQL) {
  await sql.begin(async (tx) => {
    await tx`CREATE TABLE IF NOT EXISTS linky_retired (digest BYTEA PRIMARY KEY)`;
    await tx`CREATE TABLE IF NOT EXISTS linky_delete_events (
      id TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL)`;
    await tx`
      CREATE OR REPLACE FUNCTION linky_guard_address() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtextextended(NEW.pubkey, 0));
        IF EXISTS (SELECT FROM linky_retired WHERE digest = sha256(('key:' || NEW.pubkey)::bytea)) THEN
          RETURN NULL;
        END IF;
        IF TG_TABLE_NAME = 'l_users' THEN
          IF TG_OP = 'UPDATE' AND OLD.name IS NOT NULL AND NEW.name IS DISTINCT FROM OLD.name THEN
            RETURN NULL;
          END IF;
          IF NEW.name IS NOT NULL THEN
            PERFORM pg_advisory_xact_lock(hashtextextended(lower(NEW.name), 1));
            IF EXISTS (SELECT FROM linky_retired WHERE digest = sha256(('name:' || lower(NEW.name))::bytea)) THEN
              RETURN NULL;
            END IF;
          END IF;
        END IF;
        RETURN NEW;
      END $$`;
    await tx`CREATE OR REPLACE TRIGGER linky_guard_user BEFORE INSERT OR UPDATE ON l_users
      FOR EACH ROW EXECUTE FUNCTION linky_guard_address()`;
    await tx`CREATE OR REPLACE TRIGGER linky_guard_invoice BEFORE INSERT ON mint_quotes
      FOR EACH ROW EXECUTE FUNCTION linky_guard_address()`;
  });
}

export async function retireAddress(
  db: Database,
  minter: Minter,
  pubkey: string,
  eventId: string,
) {
  const { sql } = db;
  await sql`DELETE FROM linky_delete_events WHERE expires_at < NOW()`;
  const used =
    await sql`INSERT INTO linky_delete_events VALUES (${eventId}, NOW() + interval '2 minutes')
      ON CONFLICT DO NOTHING`;
  if (!used.count) return "replay";

  await reconcileClaims(db, minter, pubkey);
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${pubkey}, 0))`;
    // EXPIRED can still become PAID. Keep those rows and all recovery material intact.
    const pending = await tx`
      SELECT FROM mint_quotes q WHERE pubkey = ${pubkey}
        AND state NOT IN ('ISSUED','EXPIRED')
        AND NOT (state = 'PAID' AND EXISTS (
          SELECT FROM v1_claims c WHERE c.pubkey = q.pubkey AND c.mint_url = q.mint_url
            AND c.quote_id = q.quote_id AND c.status = 'issued_elsewhere'))
      UNION ALL
      SELECT FROM v1_claims WHERE pubkey = ${pubkey} AND status NOT IN ('spent','issued_elsewhere')
      LIMIT 1`;
    if (pending.length) return "pending";

    const [user]: { name: string | null }[] = await tx`
      SELECT name FROM l_users WHERE pubkey = ${pubkey}`;
    if (user?.name) {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(lower(${user.name}), 1))`;
      await tx`INSERT INTO linky_retired VALUES (sha256(('name:' || lower(${user.name}))::bytea))
        ON CONFLICT DO NOTHING`;
    }
    await tx`INSERT INTO linky_retired VALUES (sha256(('key:' || ${pubkey}::text)::bytea))
      ON CONFLICT DO NOTHING`;
    await tx`DELETE FROM l_users WHERE pubkey = ${pubkey}`;
    await tx`DELETE FROM v1_claims WHERE pubkey = ${pubkey} AND status = 'spent'`;
    await tx`UPDATE mint_quotes SET pubkey = '', serialized_zap_request = NULL
      WHERE pubkey = ${pubkey} AND state = 'ISSUED'`;
    return "retired";
  });
}
