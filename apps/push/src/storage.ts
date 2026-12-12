import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Database, type SQLQueryBindings } from "bun:sqlite";

export type ProofAction = "subscribe" | "unsubscribe";
export type NativePlatform = "android" | "expo";
export type WebPushSub = {
  endpoint: string;
  expirationTime: number | null;
  keys: { p256dh: string; auth: string };
};
export type NativePushSub = {
  platform: NativePlatform;
  token: string;
  dataOnly: boolean;
};
export type StoredSub = WebPushSub & { id: number };
export type StoredNativeSub = NativePushSub & { id: number };
export type ChallengeRecord = {
  nonce: string;
  pubkey: string;
  action: ProofAction;
  expiresAt: number;
  usedAt: number | null;
};
export type RegOpts = {
  cleanupLegacy?: boolean;
  installationId?: string | null;
  maxPubkeys?: number;
  maxSubs?: number;
  nowMs?: number;
};

type Tbl = { a: string; s: string; k: string; c: readonly string[] };
const WEB: Tbl = {
  a: "subscription_pubkeys",
  s: "subscriptions",
  k: "endpoint",
  c: ["endpoint", "p256dh", "auth", "expiration_time"],
};
const NATIVE: Tbl = {
  a: "native_subscription_pubkeys",
  s: "native_subscriptions",
  k: "token",
  c: ["token", "platform", "data_only"],
};

export class StorageLimitError extends Error {
  readonly status = 409;
  readonly code = "subscription_limit";
}
export class StorageConflictError extends Error {
  readonly status = 409;
  readonly code = "storage_conflict";
}

const INIT = `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL UNIQUE, installation_id TEXT, p256dh TEXT NOT NULL, auth TEXT NOT NULL, expiration_time INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subscription_pubkeys (subscription_id INTEGER NOT NULL, pubkey TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (subscription_id, pubkey), FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_subscription_pubkeys_pubkey ON subscription_pubkeys (pubkey);
CREATE TABLE IF NOT EXISTS native_subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, installation_id TEXT, platform TEXT NOT NULL CHECK (platform IN ('android', 'expo')), data_only INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS native_subscription_pubkeys (subscription_id INTEGER NOT NULL, pubkey TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (subscription_id, pubkey), FOREIGN KEY (subscription_id) REFERENCES native_subscriptions(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_native_subscription_pubkeys_pubkey ON native_subscription_pubkeys (pubkey);
CREATE TABLE IF NOT EXISTS challenges (nonce TEXT PRIMARY KEY, pubkey TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('subscribe', 'unsubscribe')), expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_challenges_pubkey_action ON challenges (pubkey, action);
CREATE TABLE IF NOT EXISTS seen_events (event_id TEXT PRIMARY KEY, first_seen_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_seen_events_first_seen_at ON seen_events (first_seen_at);
CREATE TABLE IF NOT EXISTS recurring_reminders (pubkey TEXT NOT NULL, notify_at INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (pubkey, notify_at));
CREATE INDEX IF NOT EXISTS idx_recurring_reminders_notify_at ON recurring_reminders (notify_at);
CREATE TABLE IF NOT EXISTS push_stats (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
INSERT OR IGNORE INTO push_stats (name, value) VALUES ('sent', 0), ('failed', 0);`;

const MIGRATE_NATIVE = `CREATE TABLE native_subscriptions_new (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, installation_id TEXT, platform TEXT NOT NULL CHECK (platform IN ('android', 'expo')), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
INSERT INTO native_subscriptions_new (id, token, installation_id, platform, created_at, updated_at) SELECT id, token, installation_id, platform, created_at, updated_at FROM native_subscriptions;
DROP TABLE native_subscriptions; ALTER TABLE native_subscriptions_new RENAME TO native_subscriptions;`;

export function createStorage(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  const run = (q: string, a: SQLQueryBindings[] = []) => db.query(q).run(...a);
  const get = <T>(q: string, a: SQLQueryBindings[] = []) =>
    db.query<T, SQLQueryBindings[]>(q).get(...a);
  const all = <T>(q: string, a: SQLQueryBindings[] = []) =>
    db.query<T, SQLQueryBindings[]>(q).all(...a);
  const tx = <T>(fn: () => T) => db.transaction(fn)();

  db.exec(INIT);
  const addCol = (tbl: string, col: string, def: string) => {
    const cols = all<{ name: string }>(`PRAGMA table_info(${tbl})`);
    if (!cols.some((c) => c.name === col))
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN ${col} ${def};`);
  };
  addCol("subscriptions", "installation_id", "TEXT");
  const metaQ =
    "SELECT sql FROM sqlite_master WHERE type='table' AND name='native_subscriptions'";
  if (get<{ sql: string }>(metaQ)?.sql.includes("'expo'") === false) {
    // SQLite cannot alter a CHECK constraint in place, so older DBs rebuild native_subscriptions.
    db.exec("PRAGMA foreign_keys = OFF;");
    try {
      tx(() => {
        db.exec(MIGRATE_NATIVE);
        if (all("PRAGMA foreign_key_check(native_subscription_pubkeys)").length)
          throw new Error("native_subscriptions rebuild broke foreign keys");
      });
    } finally {
      db.exec("PRAGMA foreign_keys = ON;");
    }
  }
  addCol("native_subscriptions", "data_only", "INTEGER NOT NULL DEFAULT 0");
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_installation_id ON subscriptions (installation_id) WHERE installation_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_native_subscriptions_installation_id ON native_subscriptions (installation_id) WHERE installation_id IS NOT NULL;`);

  const findId = (t: Tbl, key: SQLQueryBindings, inst: string | null) => {
    const q1 = `SELECT id FROM ${t.s} WHERE ${t.k}=?`;
    const id = get<{ id: number }>(q1, [key])?.id;
    if (id !== undefined) return id;
    if (!inst) return null;
    const q2 = `SELECT id FROM ${t.s} WHERE installation_id=?`;
    return get<{ id: number }>(q2, [inst])?.id ?? null;
  };
  const consume = (nonces: string[], now: number) => {
    const q =
      "UPDATE challenges SET used_at=? WHERE nonce=? AND used_at IS NULL AND expires_at>?";
    for (const n of nonces)
      if (run(q, [now, n, now]).changes !== 1)
        throw new StorageConflictError("Challenge expired or used");
  };
  const pruneOrphan = (t: Tbl, id: number) => {
    const q = `SELECT COUNT(*) AS n FROM ${t.a} WHERE subscription_id=?`;
    if ((get<{ n: number }>(q, [id])?.n ?? 0) > 0) return false;
    run(`DELETE FROM ${t.s} WHERE id=?`, [id]);
    return true;
  };
  const pruneChallenges = (now: number) => {
    const q =
      "DELETE FROM challenges WHERE expires_at<=? OR (used_at IS NOT NULL AND used_at<=?)";
    run(q, [now, now - 86_400_000]);
  };

  function register(
    t: Tbl,
    vals: SQLQueryBindings[],
    pks: string[],
    nonces: string[],
    o: RegOpts = {},
  ) {
    const {
      cleanupLegacy = false,
      installationId: inst = null,
      maxPubkeys = 8,
      maxSubs = 16,
      nowMs: now = Date.now(),
    } = o;
    if (pks.length > maxPubkeys)
      throw new StorageLimitError(`At most ${maxPubkeys} pubkeys`);
    const exId = findId(t, vals[0], inst);
    const curQ = `SELECT pubkey FROM ${t.a} WHERE subscription_id=?`;
    const cur = new Set(
      exId === null
        ? []
        : all<{ pubkey: string }>(curQ, [exId]).map((r) => r.pubkey),
    );
    const cntQ = `SELECT COUNT(*) AS n FROM ${t.a} WHERE pubkey=? AND (? IS NULL OR subscription_id!=?)`;
    for (const pk of pks)
      if (
        !cur.has(pk) &&
        (get<{ n: number }>(cntQ, [pk, exId, exId])?.n ?? 0) >= maxSubs
      )
        throw new StorageLimitError(`Pubkey ${pk} reached max ${maxSubs}`);

    consume(nonces, now);
    let subId = exId ?? 0;
    if (exId !== null) {
      const sets = t.c.map((c) => `${c}=?`).join(",");
      run(
        `UPDATE ${t.s} SET ${sets},installation_id=?,updated_at=? WHERE id=?`,
        [...vals, inst, now, exId],
      );
    } else {
      const cols = [...t.c, "installation_id", "created_at", "updated_at"];
      const iq = `INSERT INTO ${t.s} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
      subId = Number(run(iq, [...vals, inst, now, now]).lastInsertRowid);
      if (!Number.isSafeInteger(subId)) throw new Error("Rowid overflow");
    }
    if (cleanupLegacy) {
      const affected = new Set<number>();
      const fq = `SELECT sp.subscription_id AS id FROM ${t.a} sp JOIN ${t.s} s ON s.id=sp.subscription_id WHERE sp.pubkey=? AND sp.subscription_id!=? AND s.installation_id IS NULL`;
      const dq = `DELETE FROM ${t.a} WHERE subscription_id=? AND pubkey=?`;
      for (const pk of pks)
        for (const { id } of all<{ id: number }>(fq, [pk, subId]))
          if (run(dq, [id, pk]).changes > 0) affected.add(id);
      for (const id of affected) pruneOrphan(t, id);
    }
    run(`DELETE FROM ${t.a} WHERE subscription_id=?`, [subId]);
    const iq = `INSERT INTO ${t.a} (subscription_id,pubkey,created_at) VALUES (?,?,?)`;
    for (const pk of pks) run(iq, [subId, pk, now]);
  }

  function unregister(
    t: Tbl,
    key: string,
    pks: string[],
    nonces: string[],
    now: number,
  ) {
    const id = findId(t, key, null);
    if (id === null) return { removedPubkeys: 0, removedSubscription: false };
    consume(nonces, now);
    const dq = `DELETE FROM ${t.a} WHERE subscription_id=? AND pubkey=?`;
    let removedPubkeys = 0;
    for (const pk of pks) removedPubkeys += run(dq, [id, pk]).changes;
    return { removedPubkeys, removedSubscription: pruneOrphan(t, id) };
  }

  return {
    close: () => db.close(),
    pruneChallenges,
    createChallenge(pk: string, act: ProofAction, exp: number, now: number) {
      pruneChallenges(now);
      const q =
        "INSERT OR IGNORE INTO challenges (nonce,pubkey,action,expires_at,used_at,created_at) VALUES (?,?,?,?,NULL,?)";
      for (let i = 0; i < 5; i += 1) {
        const rnd = crypto.getRandomValues(new Uint8Array(24));
        const nonce = Buffer.from(rnd).toString("base64url");
        if (run(q, [nonce, pk, act, exp, now]).changes === 1) return nonce;
      }
      throw new StorageConflictError("Failed to allocate challenge nonce");
    },
    getChallenge(n: string) {
      const q =
        "SELECT nonce,pubkey,action,expires_at AS expiresAt,used_at AS usedAt FROM challenges WHERE nonce=?";
      return get<ChallengeRecord>(q, [n]);
    },
    registerWeb(s: WebPushSub, pks: string[], ns: string[], o?: RegOpts) {
      const v = [s.endpoint, s.keys.p256dh, s.keys.auth, s.expirationTime];
      tx(() => register(WEB, v, pks, ns, o));
    },
    registerNative(d: NativePushSub, pks: string[], ns: string[], o?: RegOpts) {
      const v = [d.token, d.platform, d.dataOnly ? 1 : 0];
      tx(() => register(NATIVE, v, pks, ns, o));
    },
    unregister(
      k: "web" | "native",
      key: string,
      pks: string[],
      ns: string[],
      now = Date.now(),
    ) {
      return tx(() =>
        unregister(k === "web" ? WEB : NATIVE, key, pks, ns, now),
      );
    },
    removeSub(k: "web" | "native", id: number) {
      run(`DELETE FROM ${k === "web" ? WEB.s : NATIVE.s} WHERE id=?`, [id]);
    },
    webSubs(pk: string): StoredSub[] {
      const q =
        "SELECT s.id,s.endpoint,s.p256dh,s.auth,s.expiration_time AS exp FROM subscription_pubkeys sp JOIN subscriptions s ON s.id=sp.subscription_id WHERE sp.pubkey=?";
      type R = {
        id: number;
        endpoint: string;
        p256dh: string;
        auth: string;
        exp: number | null;
      };
      return all<R>(q, [pk])
        .filter((r) => Number.isSafeInteger(r.id))
        .map(({ id, endpoint, exp, p256dh, auth }) => ({
          id,
          endpoint,
          expirationTime: exp,
          keys: { p256dh, auth },
        }));
    },
    nativeSubs(pk: string): StoredNativeSub[] {
      const q =
        "SELECT s.id,s.platform,s.token,s.data_only AS d FROM native_subscription_pubkeys sp JOIN native_subscriptions s ON s.id=sp.subscription_id WHERE sp.pubkey=?";
      type R = {
        id: number;
        platform: NativePlatform;
        token: string;
        d: number;
      };
      return all<R>(q, [pk])
        .filter((r) => Number.isSafeInteger(r.id))
        .map(({ id, platform, token, d }) => ({
          id,
          platform,
          token,
          dataOnly: d === 1,
        }));
    },
    getSubscribedPubkeys() {
      const q =
        "SELECT pubkey FROM subscription_pubkeys UNION SELECT pubkey FROM native_subscription_pubkeys ORDER BY pubkey";
      return all<{ pubkey: string }>(q).map((r) => r.pubkey);
    },
    replaceReminders(
      pk: string,
      secs: number[],
      nonces: string[],
      max = 32,
      now = Date.now(),
    ) {
      if (secs.length > max)
        throw new StorageLimitError(`At most ${max} reminders`);
      const nowSec = Math.floor(now / 1000);
      const iq =
        "INSERT OR IGNORE INTO recurring_reminders (pubkey,notify_at,created_at) VALUES (?,?,?)";
      tx(() => {
        consume(nonces, now);
        run("DELETE FROM recurring_reminders WHERE pubkey=?", [pk]);
        for (const s of secs) if (s >= nowSec) run(iq, [pk, s, now]);
      });
    },
    takeDueReminders(nowSec: number, staleBefore: number) {
      const sq =
        "SELECT pubkey,notify_at AS notifyAtSec FROM recurring_reminders WHERE notify_at<=? ORDER BY notify_at";
      return tx(() => {
        run("DELETE FROM recurring_reminders WHERE notify_at<?", [staleBefore]);
        const due = all<{ pubkey: string; notifyAtSec: number }>(sq, [nowSec]);
        run("DELETE FROM recurring_reminders WHERE notify_at<=?", [nowSec]);
        return due;
      });
    },
    recordSeenEvent(id: string, ts: number) {
      const q =
        "INSERT OR IGNORE INTO seen_events (event_id,first_seen_at) VALUES (?,?)";
      return run(q, [id, ts]).changes === 1;
    },
    pruneSeenEvents: (now: number, maxAge: number) =>
      void run("DELETE FROM seen_events WHERE first_seen_at<=?", [
        now - maxAge,
      ]),
    countDelivery: (o: "sent" | "failed") =>
      void run("UPDATE push_stats SET value=value+1 WHERE name=?", [o]),
  };
}
export type PushStorage = ReturnType<typeof createStorage>;
