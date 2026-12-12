import { createECDH } from "node:crypto";
import { blindMessage, MintOperationError, OutputData } from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";
import * as D from "../domain";
import { Inspector } from "../inspector/Inspector";
import type { LoadedWallet } from "../mint/Mints";
import { makeInMemoryKeyValueStore } from "../ports";
import * as H from "../testing/harness";
import { Proof } from "../token/codec";
import * as Core from "./core";
import {
  createFastDeterministicOutput,
  fastBlindMessage,
  type CreateEcdh,
} from "./fastBlind";

const mint = D.MintUrl.make("https://mint.example");
const ksId = D.KeysetId.make(H.KEYSET_HEX);
const scope = { mint, unit: D.CurrencyUnit.make("sat"), keysetId: ksId };

describe("withKeyLease & counters & collision recovery", () => {
  it("renews leases past ttl, fails fast on timeout=0, and releases on failure", async () => {
    const kv = makeInMemoryKeyValueStore();
    const out = await Effect.runPromise(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        const h = yield* Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(finish)),
          Core.withKeyLease(kv, "k", { ttlMs: 1_000 }),
          Effect.forkChild,
        );
        yield* Deferred.await(entered);
        yield* TestClock.adjust("1500 millis");
        const past = yield* kv.tryAcquireLease("k", 1_000);
        yield* Deferred.succeed(finish, undefined);
        yield* Fiber.join(h);
        return [past, (yield* kv.tryAcquireLease("k", 1_000)) !== null];
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(out).toEqual([null, true]);
    const kv2 = makeInMemoryKeyValueStore();
    expect(
      await Effect.runPromise(kv2.tryAcquireLease("k", 60_000)),
    ).not.toBeNull();
    expect(
      await Effect.runPromiseExit(
        Effect.void.pipe(Core.withKeyLease(kv2, "k", { acquireTimeoutMs: 0 })),
      ),
    ).toEqual(
      Exit.fail(
        expect.objectContaining({ _tag: "LeaseLockTimeout", key: "k" }),
      ),
    );
    const kv3 = makeInMemoryKeyValueStore();
    await Effect.runPromise(
      Effect.fail("boom").pipe(Core.withKeyLease(kv3, "k"), Effect.ignore),
    );
    expect(
      await Effect.runPromise(kv3.tryAcquireLease("k", 60_000)),
    ).not.toBeNull();
  });
  it("advances counters monotonically from 1 and scans 100-slot windows via probeLastSignedCounter", async () => {
    expect(Core.deterministicCounterKey(scope)).toBe(
      `linkshu.detCounter.https%3A%2F%2Fmint.example.sat.${H.KEYSET_HEX}`,
    );
    const kv = makeInMemoryKeyValueStore();
    const inspector = Effect.runSync(Inspector.orNoop);
    expect(await Effect.runPromise(Core.readCounter(kv, scope))).toBe(1);
    expect(
      await Effect.runPromise(
        Core.advanceCounterTo(kv, inspector, scope, 5, "used"),
      ),
    ).toBe(5);
    expect(
      await Effect.runPromise(
        Core.advanceCounterTo(kv, inspector, scope, 3, "collision-recovery"),
      ),
    ).toBe(5);
    const restore = vi.fn();
    const probeLastSignedCounter = vi.fn(async (s: number, n: number) =>
      s > 630 ? null : Math.min(s + n - 1, 630),
    );
    const wallet: Pick<LoadedWallet, "restore" | "probeLastSignedCounter"> = {
      restore,
      probeLastSignedCounter,
    };
    const next = await Effect.runPromise(
      Core.recoverFromCollision(
        { kv, inspector, wallet, scope, fallbackBump: 128 },
        363,
        new MintOperationError(11002, "outputs have already been signed"),
      ),
    );
    expect(next).toBe(631);
    expect(await Effect.runPromise(Core.readCounter(kv, scope))).toBe(631);
    expect(restore).not.toHaveBeenCalled();
    expect(probeLastSignedCounter.mock.calls).toEqual([
      [363, 100, ksId],
      [463, 100, ksId],
      [563, 100, ksId],
      [631, 100, ksId],
    ]);
  });
});

describe("checkProofStates & fastBlind", () => {
  const mkP = (secret: string) =>
    new Proof({ id: ksId, amount: D.Amount.make(1), secret, C: H.PUBKEY_HEX });
  const mkW = (
    ans: (ss: ReadonlyArray<string>) => Promise<Array<H.ProofStateName>>,
  ) =>
    H.fakeWallet({
      checkProofsStates: (ps) => {
        const ss = ps.map((p) => p.secret ?? "");
        return ans(ss).then((ns) =>
          ns.map((state, i) => ({ Y: ss[i] ?? "", state, witness: null })),
        );
      },
    });
  it("keeps index alignment across short/overlong chunks and fails on chunk error", async () => {
    const ins = Array.from({ length: 220 }, (_, i) => mkP(`p-${i}`));
    const res = await Effect.runPromise(
      Core.checkProofStates(
        mkW((ss) =>
          ss[0] === "p-0"
            ? Promise.resolve(["UNSPENT", "SPENT"])
            : ss[0] === "p-100"
              ? Promise.resolve([
                  ...Array.from(
                    { length: 100 },
                    (): H.ProofStateName => "UNSPENT",
                  ),
                  "SPENT",
                  "SPENT",
                  "SPENT",
                ])
              : Promise.resolve(ss.map((): H.ProofStateName => "SPENT")),
        ),
        mint,
        ins,
      ),
    );
    expect(res).toHaveLength(220);
    expect(
      [0, 1, 2, 99, 100, 199, 200, 219].map((i) => Core.answerAt(res, i)),
    ).toEqual([
      "unspent",
      "spent",
      "unknown",
      "unknown",
      "unspent",
      "unspent",
      "spent",
      "spent",
    ]);
    const spent = Core.spentSecrets(ins, res);
    expect(
      ["p-1", "p-2", "p-99", "p-100", "p-200"].map((s) => spent.has(s)),
    ).toEqual([true, false, false, false, true]);
    const failW = mkW((ss) =>
      ss[0] === "p-100"
        ? Promise.reject(new TypeError("chunk 2"))
        : Promise.resolve(ss.map((): H.ProofStateName => "SPENT")),
    );
    const err = await Effect.runPromise(
      Effect.flip(
        Core.checkProofStates(
          failW,
          mint,
          Array.from({ length: 250 }, (_, i) => mkP(`p-${i}`)),
        ),
      ),
    );
    expect(err).toMatchObject({ _tag: "MintUnreachable", mint });
  });
  it("fastBlind matches cashu-ts blindMessage and deterministic outputs for v00 and v01 keysets", () => {
    const nodeEcdh: CreateEcdh = (curve) => createECDH(curve);
    const spy = vi.fn(nodeEcdh);
    const secret = new TextEncoder().encode("deadbeef".repeat(8));
    const r =
      0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcden;
    const fast = fastBlindMessage(secret, r, spy);
    const ref = blindMessage(secret, r);
    expect(spy).toHaveBeenCalledWith("secp256k1");
    expect(fast.B_.toHex(true)).toBe(ref.B_.toHex(true));
    expect(fast.r).toBe(ref.r);
    expect(fast.secret).toEqual(ref.secret);
    const seed = new Uint8Array(64).fill(7);
    for (const ks of [
      H.KEYSET_HEX,
      "016236b07d9752d5e6c819034d2b4772e71562edacf62e15ec9cdeaeafa4841d78",
    ]) {
      for (const c of [1, 42, 631]) {
        const f = createFastDeterministicOutput(16, seed, c, ks, nodeEcdh);
        const e = OutputData.createSingleDeterministicData(16, seed, c, ks);
        expect(f.blindedMessage).toEqual(e.blindedMessage);
        expect(f.blindingFactor).toBe(e.blindingFactor);
        expect(f.secret).toEqual(e.secret);
      }
    }
  });
});
