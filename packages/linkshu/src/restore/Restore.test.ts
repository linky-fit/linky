import * as C from "@cashu/cashu-ts";
import { Effect } from "effect";
import * as D from "../domain";
import type { ProofStateEntry } from "../internal/core";
import { seenMintKey } from "../mint/Mints";
import * as P from "../ports";
import * as H from "../testing/harness";
import { Proof } from "../token/codec";
import * as R from "./Restore";

const mint = D.MintUrl.make("https://mint.example");
const sat = D.CurrencyUnit.make("sat");
const ksHex = D.KeysetId.make(H.KEYSET_HEX);
const otherKs = D.KeysetId.make("009a1f293253e41f");
const scope = { mint, unit: sat, keysetId: ksHex };
const cKey = H.counterKeyOf(mint);
const curKey = R.restoreCursorKey(scope);
const p = H.proof;
const mk = (
  a: {
    signed?: ReadonlyArray<{ slot: number; proof: C.Proof }>;
    keysets?: ReadonlyArray<C.Keyset>;
    stateOf?: (s: string) => H.ProofStateName;
    receive?: (t: string) => Promise<C.Proof[]>;
  } = {},
) => {
  const calls: Array<{ start: number; keysetId: string }> = [];
  const signed = a.signed ?? [];
  const wallet = H.fakeWallet({
    ...(a.receive ? H.fakeReceiveSwap(a.receive) : {}),
    keysetId: ksHex,
    keyChain: H.fakeKeyChain(
      a.keysets ?? [new C.Keyset(ksHex, "sat", true, 0)],
    ),
    checkProofsStates: H.answerProofStates(a.stateOf),
    batchRestore: async (_g, _b, c = 0, keysetId = "") => {
      calls.push({ start: c, keysetId });
      const found = signed.filter((e) => e.slot >= c);
      return {
        proofs: found.map((e) => e.proof),
        ...(found.length
          ? { lastCounterWithSignature: Math.max(...found.map((e) => e.slot)) }
          : {}),
      };
    },
  });
  const r = H.makeSvcRunner(R.Restore, R.Restore.layerWithoutDependencies, {
    wallets: { [mint]: wallet },
  });
  return {
    ...r,
    calls,
    restore: (
      mints: ReadonlyArray<D.MintUrl> = [mint],
      onP?: (u: R.RestoreProgress) => void,
    ) => r.call((s) => s.restore(new R.RestoreDraft({ mints }), onP)),
    reclaim: (
      mints: ReadonlyArray<D.MintUrl> = [mint],
      onP?: (u: R.RestoreProgress) => void,
    ) => r.call((s) => s.restoreAndReclaim(new R.RestoreDraft({ mints }), onP)),
  };
};

describe("Restore", () => {
  it("restores unspent proofs, skips offline mints, reports progress, remembers sat keysets, and wipes seed state", async () => {
    const offline = D.MintUrl.make("https://offline.example");
    const prog: R.RestoreProgress[] = [];
    const r1 = await mk().restore([offline, mint, mint], (u) => prog.push(u));
    expect([r1.unavailableMints, r1.scannedMints]).toEqual([[offline], [mint]]);
    expect(
      prog.map((u) => [
        u.phase,
        u.completedKeysets,
        u.totalKeysets,
        u.totalMints,
      ]),
    ).toEqual([
      ["preparing", 0, 0, 2],
      ["scanning", 0, 1, 2],
      ["scanning", 1, 1, 2],
    ]);
    const h2 = mk({
      signed: [
        { slot: 1, proof: p(4, "spent") },
        { slot: 3, proof: p(4, "r1") },
        { slot: 4, proof: p(16, "pending") },
        { slot: 5, proof: p(8, "r2") },
      ],
      stateOf: (s) =>
        s === "spent" ? "SPENT" : s === "pending" ? "PENDING" : "UNSPENT",
    });
    await h2.kvSet(seenMintKey(mint), mint);
    expect(await h2.restore()).toMatchObject({
      restoredAmount: 12,
      restoredProofs: 2,
      scannedMints: [mint],
      unavailableMints: [],
    });
    const ps2 = await h2.proofs();
    expect(H.secretsOf(ps2)).toEqual(["r1", "r2"]);
    expect(H.amountIn(ps2, "available")).toBe(12);
    expect(await h2.kvGet(curKey)).toBe("6");
    expect(await h2.kvGet(cKey)).toBe("6");
    expect(h2.calls).toEqual([{ start: 0, keysetId: ksHex }]);
    await h2.call((s) => s.wipeSeedBoundState);
    expect(await h2.kvGet(cKey)).toBeNull();
    expect(await h2.kvGet(curKey)).toBeNull();
    expect(await h2.kvGet(seenMintKey(mint))).toBe(mint);
    expect(await h2.kvGet(R.seenKeysetKey(mint, sat, ksHex))).toBe(ksHex);
    expect(await h2.proofs()).toHaveLength(2);
    const h3 = mk({
      keysets: [
        new C.Keyset(ksHex, "sat", true, 0),
        new C.Keyset(otherKs, "sat", false, 0),
        new C.Keyset("00ffffffffffffff", "usd", true, 0),
      ],
    });
    await h3.restore();
    expect(h3.calls.map((c) => c.keysetId)).toEqual([ksHex, otherKs]);
    expect(await h3.kvGet(R.seenKeysetKey(mint, sat, otherKs))).toBe(otherKs);
  });
  it("restoreAndReclaim swaps only newly discovered proofs, preserves known states, and keeps proofs on swap error", async () => {
    const received: string[] = [];
    const prog: R.RestoreProgress[] = [];
    const states: ReadonlyArray<P.ProofState> = [
      "available",
      "held",
      "handedOut",
      "externalized",
      "spent",
    ];
    const h = mk({
      signed: [
        ...states.map((s, slot) => ({ slot, proof: p(8, `known-${s}`) })),
        { slot: 5, proof: p(4, "newly-found") },
      ],
      receive: async (text) => {
        expect(prog.at(-1)?.phase).toBe("refreshing");
        received.push(text);
        return [p(2, "fresh-two"), p(1, "fresh-one")];
      },
    });
    for (const s of states) await h.seed(mint, [p(8, `known-${s}`)], s);
    const first = await h.reclaim([mint], (u) => prog.push(u));
    const second = await h.reclaim();
    expect(received).toHaveLength(1);
    expect(
      C.getDecodedToken(received[0], [ksHex]).proofs.map((x) => x.secret),
    ).toEqual(["newly-found"]);
    expect(first.restore.restoredAmount).toBe(4);
    expect(first.reclaim.reclaimedAmount).toBe(3);
    expect(second.restore.restoredProofs).toBe(0);
    const ps = await h.proofs();
    for (const s of states) expect(H.stateOf(ps, `known-${s}`)).toBe(s);
    expect(H.stateOf(ps, "newly-found")).toBe("spent");
    expect(H.stateOf(ps, "fresh-two")).toBe("available");
    expect(JSON.stringify(h.events)).not.toContain("newly-found");
    const hFail = mk({
      signed: [{ slot: 1, proof: p(4, "found") }],
      receive: () => Promise.reject(new Error("down")),
    });
    const fr = await hFail.reclaim();
    const fps = await hFail.proofs();
    expect(fr.reclaim.reclaimedAmount).toBe(0);
    expect(fr.reclaim.unresolvedProofs).toEqual(fps.map((x) => x.id));
    expect(fps[0]?.state).toBe("available");
  });
  it("cursors advance monotonically and scanKeyset handles windowed, deep, and failed passes", async () => {
    expect(curKey).toBe(
      `linkshu.restoreCursor.https%3A%2F%2Fmint.example.sat.${H.KEYSET_HEX}`,
    );
    expect(R.restoreCursorKey({ ...scope, keysetId: otherKs })).not.toBe(
      curKey,
    );
    const kv = P.makeInMemoryKeyValueStore();
    expect(
      await Effect.runPromise(R.advanceRestoreCursor(kv, scope, 4200)),
    ).toBe(4200);
    expect(
      await Effect.runPromise(R.advanceRestoreCursor(kv, scope, 300)),
    ).toBe(4200);
    expect(await Effect.runPromise(kv.get(curKey))).toBe("4200");
    const dp = (s: string) =>
      new Proof({
        id: ksHex,
        amount: D.Amount.make(1),
        secret: s,
        C: H.PUBKEY_HEX,
      });
    const down = new D.MintUnreachable({ mint, detail: null });
    const scan = async (
      cursor: number,
      counter: number,
      restore: (
        start: number,
      ) => Effect.Effect<R.RestoreBatch, D.MintUnreachable>,
      states?: (
        ps: ReadonlyArray<Proof>,
      ) => Effect.Effect<ReadonlyArray<ProofStateEntry>, D.MintUnreachable>,
      known: ReadonlyArray<string> = [],
    ) => {
      const starts: number[] = [];
      const checked: Array<ReadonlyArray<string>> = [];
      const res = await Effect.runPromise(
        R.scanKeyset({
          restoreFrom: (st) => (starts.push(st), restore(st)),
          proofStates: (ps) => {
            checked.push(ps.map((x) => x.secret));
            return (
              states ??
              ((cs) => Effect.succeed(cs.map(() => ({ state: "UNSPENT" }))))
            )(ps);
          },
          knownSecrets: () => Effect.succeed(new Set(known)),
          cursor,
          counter,
        }),
      );
      return { res, starts, checked };
    };
    const s1 = await scan(
      5000,
      4500,
      () =>
        Effect.succeed({
          proofs: [dp("known"), dp("fresh"), dp("spent")],
          lastCounterWithSignature: 4500,
        }),
      (ps) =>
        Effect.succeed(
          ps.map((x) => ({
            state: x.secret === "spent" ? "SPENT" : "UNSPENT",
          })),
        ),
      ["known"],
    );
    expect(s1.starts).toEqual([1000]);
    expect(s1.checked).toEqual([["fresh", "spent"]]);
    expect(s1.res).toEqual({
      status: "ok",
      nextCursor: 4501,
      proofs: [dp("fresh")],
    });
    const s2 = await scan(4200, 4200, (st) =>
      Effect.succeed(
        st === 0
          ? { proofs: [dp("deep")], lastCounterWithSignature: 4700 }
          : { proofs: [], lastCounterWithSignature: null },
      ),
    );
    expect(s2.starts).toEqual([200, 0]);
    expect(s2.res).toEqual({
      status: "ok",
      nextCursor: 4701,
      proofs: [dp("deep")],
    });
    const s3 = await scan(0, 1, () => down);
    expect(s3.res).toEqual({ status: "unavailable" });
    expect(s3.checked).toEqual([]);
    const s4 = await scan(9000, 0, (st) =>
      st === 0
        ? down
        : Effect.succeed({ proofs: [], lastCounterWithSignature: 4900 }),
    );
    expect(s4.starts).toEqual([5000, 0]);
    expect(s4.res).toEqual({ status: "ok", nextCursor: 4901, proofs: [] });
    const s5 = await scan(
      0,
      0,
      () =>
        Effect.succeed({ proofs: [dp("fresh")], lastCounterWithSignature: 10 }),
      () => down,
    );
    expect(s5.res).toEqual({ status: "ok", nextCursor: 11, proofs: [] });
  });
});
