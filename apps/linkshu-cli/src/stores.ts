import * as L from "@linky-fit/linkshu";
import { Clock, Data, Effect, Layer, Schedule, Schema as S } from "effect";
import * as fs from "node:fs";
import * as path from "node:path";

const LOCK_RETRY = { schedule: Schedule.spaced("20 millis"), times: 500 };
class LockContended extends Data.TaggedError("LockContended")<{
  readonly lockPath: string;
}> {}
const isStale = (ms: number) => Date.now() - ms > 30_000;

function tryLock(lock: string) {
  try {
    fs.closeSync(fs.openSync(lock, "wx"));
    return true;
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "EEXIST"))
      throw err;
    // Rename aside atomically so two waiters cannot break a freshly re-acquired lock.
    const claim = `${lock}.${process.pid}.stale`;
    try {
      if (isStale(fs.statSync(lock).mtimeMs)) {
        fs.renameSync(lock, claim);
        if (isStale(fs.statSync(claim).mtimeMs)) fs.rmSync(claim);
        else fs.renameSync(claim, lock);
      }
    } catch {
      // Another process released or broke it first.
    }
    return false;
  }
}

export function makeJsonFile<A, I>(
  filePath: string,
  schema: S.Codec<A, I>,
  empty: A,
) {
  const json = S.fromJsonString(schema, { space: 2 });
  const [decode, encode] = [S.decodeUnknownSync(json), S.encodeSync(json)];
  const lock = `${filePath}.lock`;
  const readFile = (): A =>
    fs.existsSync(filePath) ? decode(fs.readFileSync(filePath, "utf8")) : empty;
  return {
    read: Effect.sync(readFile),
    modify: <B>(change: (cur: A) => readonly [A, B]) =>
      Effect.acquireUseRelease(
        Effect.suspend(() =>
          tryLock(lock) ? Effect.void : new LockContended({ lockPath: lock }),
        ).pipe(Effect.retry(LOCK_RETRY), Effect.orDie),
        () =>
          Effect.sync(() => {
            const [next, res] = change(readFile());
            const tmp = `${filePath}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, encode(next), { mode: 0o600 });
            fs.renameSync(tmp, filePath);
            return res;
          }),
        () => Effect.sync(() => fs.rmSync(lock, { force: true })),
      ),
  };
}

const KvFile = S.Struct({
  values: S.Record(S.String, S.String),
  leases: S.Record(
    S.String,
    S.Struct({ lease: L.LeaseId, expiresAt: S.Number }),
  ),
});
const omit = <V>(rec: Readonly<Record<string, V>>, key: string) =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

export function makeFileKeyValueStore(
  filePath: string,
): L.KeyValueStoreService {
  const file = makeJsonFile(filePath, KvFile, { values: {}, leases: {} });
  const withTime = <B>(fn: (now: number) => Effect.Effect<B>) =>
    Effect.flatMap(Clock.currentTimeMillis, fn);
  const putLease = (
    s: typeof KvFile.Type,
    k: string,
    lease: L.LeaseId,
    expiresAt: number,
  ) => ({
    ...s,
    leases: { ...s.leases, [k]: { lease, expiresAt } },
  });
  return {
    get: (k) => Effect.map(file.read, (s) => s.values[k] ?? null),
    set: (k, v) =>
      file.modify((s) => [
        { ...s, values: { ...s.values, [k]: v } },
        undefined,
      ]),
    remove: (k) =>
      file.modify((s) => [{ ...s, values: omit(s.values, k) }, undefined]),
    listKeys: (p) =>
      Effect.map(file.read, (s) =>
        Object.keys(s.values).filter((k) => k.startsWith(p)),
      ),
    tryAcquireLease: (k, ttl) =>
      withTime((now) =>
        file.modify((s) => {
          const held = s.leases[k];
          if (held && held.expiresAt > now) return [s, null];
          const lease = L.LeaseId.make(crypto.randomUUID());
          return [putLease(s, k, lease, now + ttl), lease];
        }),
      ),
    renewLease: (k, lease, ttl) =>
      withTime((now) =>
        file.modify((s) => [
          s.leases[k]?.lease === lease ? putLease(s, k, lease, now + ttl) : s,
          undefined,
        ]),
      ),
    releaseLease: (k, lease) =>
      file.modify((s) => [
        s.leases[k]?.lease === lease ? { ...s, leases: omit(s.leases, k) } : s,
        undefined,
      ]),
  };
}

export function makeFileOperationStore(
  filePath: string,
): L.OperationStoreService {
  const file = makeJsonFile(filePath, S.Array(L.StoredOperation), []);
  return {
    insert: (op) =>
      file.modify((rows) => {
        const id = L.OperationId.make(L.deriveStoreId(L.operationKeyOf(op)));
        const stored = new L.StoredOperation({ ...op, id });
        return [[...rows.filter((r) => r.id !== id), stored], stored];
      }),
    update: (id, patch) =>
      file.modify((rows) => [
        rows.map((r) => (r.id === id ? L.applyOperationPatch(r, patch) : r)),
        undefined,
      ]),
    loadAll: file.read,
  };
}

export function makeFileProofStore(filePath: string): L.ProofStoreService {
  const file = makeJsonFile(filePath, S.Array(L.StoredProof), []);
  return {
    write: (batch) =>
      Effect.flatMap(Clock.currentTimeMillis, (ms) =>
        file.modify((rows) => {
          const byId = new Map(rows.map((r) => [r.id, r]));
          const stored = L.applyProofWrite(
            byId,
            batch,
            L.UnixSeconds.make(Math.floor(ms / 1000)),
          );
          return [[...byId.values()], stored];
        }),
      ),
    ...L.proofReadsOf(file.read),
  };
}

export const fileStores = (dir: string) => ({
  keyValueStore: Layer.sync(L.KeyValueStore, () =>
    makeFileKeyValueStore(path.join(dir, "kv.json")),
  ),
  proofStore: Layer.sync(L.ProofStore, () =>
    makeFileProofStore(path.join(dir, "proofs.json")),
  ),
  operationStore: Layer.sync(L.OperationStore, () =>
    makeFileOperationStore(path.join(dir, "operations.json")),
  ),
});
