import * as L from "@linky-fit/linkshu";
import { expect, it } from "bun:test";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as S from "./stores";

const Counters = Schema.Record(Schema.String, Schema.Number);
const run = Effect.runPromise;
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const tmp = (name: string) =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), "linkshu-cli-")), name);
const mint = L.MintUrl.make("https://mint.example");
const unit = L.CurrencyUnit.make("sat");
const melt = (quoteId: string) =>
  new L.NewOperation({
    keysetId: null,
    feeReserve: null,
    inputsTotal: null,
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    tokenText: null,
    error: null,
    kind: "melt",
    status: "pending",
    mint,
    unit,
    amount: L.Amount.make(21),
    quoteId: L.QuoteId.make(quoteId),
    createdAt: L.UnixSeconds.make(1_700_000_000),
  });
const proof = (secret: string) =>
  new L.NewProof({
    mint,
    unit,
    keysetId: L.KeysetId.make("009a1f293253e41e"),
    amount: L.Amount.make(4),
    secret,
    C: "02" + "ab".repeat(32),
    dleq: null,
    state: "available",
    operationId: null,
  });

it("handles corrupt JSON, stale locks, and concurrent multi-process writes", async () => {
  const p1 = tmp("c1.json");
  fs.writeFileSync(p1, "{ not json");
  expect(() => Effect.runSync(S.makeJsonFile(p1, Counters, {}).read)).toThrow();
  const p2 = tmp("c2.json");
  fs.writeFileSync(`${p2}.lock`, "");
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(`${p2}.lock`, old, old);
  const f2 = S.makeJsonFile(p2, Counters, {});
  await run(f2.modify(() => [{ a: 1 }, null]));
  eq(await run(f2.read), { a: 1 });
  const p3 = tmp("c3.json");
  const worker = path.join(path.dirname(p3), "worker.ts");
  fs.writeFileSync(
    worker,
    `import { Effect, Schema } from ${JSON.stringify(Bun.resolveSync("effect", import.meta.dir))};
     import { makeJsonFile } from ${JSON.stringify(path.join(import.meta.dir, "stores.ts"))};
     const f = makeJsonFile(${JSON.stringify(p3)}, Schema.Record(Schema.String, Schema.Number), {});
     for (let i = 0; i < 20; i += 1) await Effect.runPromise(f.modify((c) => [{ total: (c["total"] ?? 0) + 1 }, null]));`,
  );
  const procs = Array.from({ length: 4 }, () =>
    Bun.spawn(["bun", worker], { stdout: "pipe", stderr: "pipe" }),
  );
  eq(await Promise.all(procs.map((w) => w.exited)), [0, 0, 0, 0]);
  eq(await run(S.makeJsonFile(p3, Counters, {}).read), { total: 80 });
}, 30_000);

it("persists leases, ignores stale releases, and renews past first ttl", async () => {
  const p1 = tmp("kv1.json");
  const open1 = () => S.makeFileKeyValueStore(p1);
  expect(await run(open1().tryAcquireLease("c", 5_000))).not.toBeNull();
  eq(await run(open1().tryAcquireLease("c", 5_000)), null);
  const s = S.makeFileKeyValueStore(tmp("kv2.json"));
  const stale = await run(s.tryAcquireLease("c", 1));
  if (!stale) throw new Error("expected first acquisition");
  await Bun.sleep(10);
  const cur = await run(s.tryAcquireLease("c", 5_000));
  await run(s.releaseLease("c", stale));
  expect(cur).not.toBeNull();
  eq(await run(s.tryAcquireLease("c", 5_000)), null);
  const p3 = tmp("kv3.json");
  const open3 = () => S.makeFileKeyValueStore(p3);
  const got = await run(
    Effect.gen(function* () {
      const lease = yield* open3().tryAcquireLease("c", 1_000);
      if (!lease) throw new Error("expected first acquisition");
      yield* TestClock.adjust("800 millis");
      yield* open3().renewLease("c", lease, 1_000);
      yield* TestClock.adjust("800 millis");
      return yield* open3().tryAcquireLease("c", 1_000);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  eq(got, null);
});

it("upserts operations and proofs and handles concurrent writes", async () => {
  const pOp = tmp("operations.json");
  const openOp = () => S.makeFileOperationStore(pOp);
  const a = await run(openOp().insert(melt("q1")));
  const b = await run(openOp().insert(melt("q1")));
  const c = await run(openOp().insert(melt("q2")));
  eq([a.id === b.id, c.id !== a.id], [true, true]);
  expect(await run(openOp().loadAll)).toHaveLength(2);
  const pPr = tmp("proofs.json");
  const openPr = () => S.makeFileProofStore(pPr);
  const [pa] = await run(openPr().write({ insert: [proof("aa")] }));
  const [pb] = await run(openPr().write({ insert: [proof("aa")] }));
  eq(pa?.id, pb?.id);
  expect(pa?.createdAt).toBeGreaterThan(0);
  expect(await run(openPr().loadUnspent)).toHaveLength(1);
  const s = S.makeFileProofStore(tmp("proofs2.json"));
  const writes = Array.from({ length: 25 }, (_, i) =>
    s.write({ insert: [proof(`x${i}`)] }),
  );
  await run(Effect.all(writes, { concurrency: "unbounded" }));
  expect(await run(s.loadUnspent)).toHaveLength(25);
});
