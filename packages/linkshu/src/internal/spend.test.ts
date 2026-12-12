import * as C from "@cashu/cashu-ts";
import { Effect, Exit } from "effect";
import * as D from "../domain";
import * as P from "../ports";
import * as H from "../testing/harness";
import { toDomainProofs } from "../token/codec";
import { toNewProofs } from "./core";
import {
  LOST_SWAP_KEY_PREFIX,
  selectSpendableProofs,
  settleSwap,
  swapProofsForAmount,
} from "./spend";

const mint = D.MintUrl.make("https://mint.example");
const sat = D.CurrencyUnit.make("sat");
const scope = { mint, unit: sat, keysetId: D.KeysetId.make(H.KEYSET_HEX) };
const p = H.proof;
const secs = (ps: ReadonlyArray<P.StoredProof>, st: P.ProofState) =>
  H.secretsOf(H.proofsIn(ps, st));
const cOf = (t: C.OutputType | undefined) =>
  t?.type === "deterministic" ? t.counter : -1;
type Ans = "answer" | "lose" | "drop" | Error | { readonly ranThen: Error };
const mk = (
  a: { stateOf?: (s: string) => H.ProofStateName; err?: unknown } = {},
) => {
  const checked: string[][] = [];
  const writes: P.ProofWrite[] = [];
  const spent = new Set<string>();
  const pending = new Set<string>();
  const silent = new Set<string>();
  const signed = new Map<number, C.Proof>();
  const restores: Array<[number, number]> = [];
  const previews = new WeakMap<
    C.SwapPreview,
    { send: number; keep: number; ins: string[] }
  >();
  const st: { ans: Ans } = { ans: "answer" };
  const store = P.makeInMemoryProofStore();
  const proofStore: P.ProofStoreService = {
    ...store,
    write: (b) => (writes.push(b), store.write(b)),
  };
  const kv = P.makeInMemoryKeyValueStore();
  const wallet = H.fakeWallet({
    prepareSwapToSend: async (_a, ps, _c, out) => {
      const pv: C.SwapPreview = {
        amount: C.Amount.from(4),
        fees: C.Amount.from(0),
        keysetId: H.KEYSET_HEX,
        inputs: ps.map((i) => ({ ...i, amount: C.Amount.from(i.amount) })),
        sendOutputs: [H.plannedOutput(4)],
        keepOutputs: [H.plannedOutput(2)],
      };
      previews.set(pv, {
        send: cOf(out?.send),
        keep: cOf(out?.keep),
        ins: ps.map((i) => i.secret),
      });
      return pv;
    },
    completeSwap: (pv) => {
      const sw = previews.get(pv);
      const { ans } = st;
      if (!sw) return Promise.reject(new Error("unknown"));
      if (ans instanceof Error) return Promise.reject(ans);
      if (ans === "drop") return H.failNet();
      if (signed.has(sw.send) || signed.has(sw.keep))
        return H.failMint(11005, "outputs have already been signed");
      const [send, keep] = [p(4, `send@${sw.send}`), p(2, `keep@${sw.keep}`)];
      sw.ins.forEach((s) => spent.add(s));
      signed.set(sw.send, send).set(sw.keep, keep);
      if (typeof ans === "object") return Promise.reject(ans.ranThen);
      return ans === "lose"
        ? H.failNet()
        : Promise.resolve({ keep: [keep], send: [send] });
    },
    restore: async (start, count) => {
      restores.push([start, count]);
      const slots = [...signed.keys()].filter(
        (s) => s >= start && s < start + count,
      );
      return {
        proofs: slots.flatMap((s) => signed.get(s) ?? []),
        ...(slots.length
          ? { lastCounterWithSignature: Math.max(...slots) }
          : {}),
      };
    },
    checkProofsStates: (ps) => {
      checked.push(ps.map((e) => e.secret ?? ""));
      if (a.err !== undefined) return Promise.reject(a.err);
      if (ps.some((e) => silent.has(e.secret))) return Promise.resolve([]);
      return H.answerProofStates(
        a.stateOf ??
          ((s) =>
            pending.has(s) ? "PENDING" : spent.has(s) ? "SPENT" : "UNSPENT"),
      )(ps);
    },
  });
  const ctx = {
    kv,
    proofStore,
    inspector: H.recordingInspector().service,
    wallet,
    mint,
    unit: sat,
    reason: "test",
  };
  const seed = (
    ps: C.Proof[] = [p(6, "in-1")],
    state: P.ProofState = "available",
    m = mint,
  ) => {
    const rows = toNewProofs(ps, m, sat, state, null);
    assert(rows !== null);
    return Effect.runPromise(store.write({ insert: rows }));
  };
  const swap = (sec = "in-1") =>
    Effect.runPromiseExit(
      swapProofsForAmount(
        { ...ctx, scope },
        {
          amount: D.Amount.make(4),
          proofs: toDomainProofs([p(6, sec)]) ?? [],
          available: 6,
        },
      ),
    );
  const select = () => Effect.runPromise(selectSpendableProofs(ctx));
  const attempt = () =>
    Effect.runPromise(
      Effect.flatMap(kv.listKeys(LOST_SWAP_KEY_PREFIX), (ks) =>
        ks[0] ? kv.get(ks[0]) : Effect.succeed(null),
      ),
    );
  return {
    ctx,
    checked,
    writes,
    st,
    spent,
    pending,
    silent,
    signed,
    restores,
    seed,
    swap,
    select,
    attempt,
    proofs: () => Effect.runPromise(store.all),
  };
};
const handedOut = (s: string) => {
  const rows = toNewProofs([p(6, s)], mint, sat, "handedOut", null);
  assert(rows !== null);
  return { proofs: rows, reason: "send" };
};

describe("spend", () => {
  it("selects spendable proofs via NUT-07 and settles swaps atomically", async () => {
    const h = mk({
      stateOf: (s) =>
        s === "gone" ? "SPENT" : s === "locked" ? "PENDING" : "UNSPENT",
    });
    await h.seed([p(4, "ok"), p(2, "gone"), p(8, "locked")]);
    await h.seed([p(16, "held")], "held");
    await h.seed([p(32, "out")], "handedOut");
    await h.seed(
      [p(64, "foreign")],
      "available",
      D.MintUrl.make("https://other.example"),
    );
    const sel = await h.select();
    expect(h.checked).toEqual([["ok", "gone", "locked"]]);
    expect(H.secretsOf(sel.spendable)).toEqual(["ok"]);
    expect(sel.available).toBe(4);
    expect(secs(await h.proofs(), "spent")).toEqual(["gone"]);
    const hErr = mk({ err: new TypeError("fetch failed") });
    await hErr.seed([p(4, "ok")]);
    const err = await Effect.runPromise(
      Effect.flip(selectSpendableProofs(hErr.ctx)),
    );
    expect(err._tag).toBe("MintUnreachable");
    expect(secs(await hErr.proofs(), "available")).toEqual(["ok"]);
    const h1 = mk();
    const off1 = await h1.seed([p(4, "a1"), p(8, "b1")]);
    h1.writes.length = 0;
    const sw1 = { keep: [p(4, "a1"), p(3, "change")], send: [p(6, "s1")] };
    const out1 = await Effect.runPromise(
      settleSwap(h1.ctx, off1, sw1, "settle", [handedOut("s1")]),
    );
    const ps1 = await h1.proofs();
    expect(h1.writes).toHaveLength(1);
    expect(H.secretsOf(out1?.freshKeep ?? [])).toEqual(["change"]);
    expect(secs(ps1, "handedOut")).toEqual(["s1"]);
    expect(secs(ps1, "spent")).toEqual(["b1"]);
    const h2 = mk();
    const off2 = await h2.seed([p(4, "a1")]);
    const sw2 = {
      keep: [{ ...p(1, "bad"), C: "not-hex" }],
      send: [p(3, "s1")],
    };
    const r2 = await Effect.runPromise(
      settleSwap(h2.ctx, off2, sw2, "settle", [handedOut("s1")]),
    );
    expect(r2).toBeNull();
    const ps2 = await h2.proofs();
    expect(secs(ps2, "available")).toEqual(["a1"]);
    expect(secs(ps2, "handedOut")).toEqual(["s1"]);
  });
  it("reclaims lost outputs atomically, ignores foreign signatures when swap never ran, and handles rejections", async () => {
    const h1 = mk();
    await h1.seed();
    h1.st.ans = "lose";
    expect(Exit.isFailure(await h1.swap())).toBe(true);
    expect(await h1.attempt()).toContain("in-1");
    h1.writes.length = 0;
    const sel = await h1.select();
    expect(h1.restores).toEqual([
      [1, 1],
      [65, 1],
    ]);
    expect(H.secretsOf(sel.spendable)).toEqual(["keep@65", "send@1"]);
    expect(h1.writes).toHaveLength(1);
    expect(secs(await h1.proofs(), "spent")).toEqual(["in-1"]);
    const h2 = mk();
    await h2.seed();
    h2.st.ans = "drop";
    await h2.swap();
    h2.spent.add("in-1");
    h2.signed
      .set(1, p(1, "other-1"))
      .set(65, p(1, "other-2"))
      .set(66, p(4, "other-3"));
    await h2.select();
    expect(H.secretsOf(await h2.proofs())).toEqual(["in-1"]);
    expect(await h2.attempt()).toBeNull();
    for (const err of [
      new C.MintOperationError(11001, "spent"),
      new C.MintOperationError(11005, "already signed"),
    ]) {
      const h = mk();
      h.st.ans = err;
      expect(Exit.isFailure(await h.swap())).toBe(true);
      expect(await h.attempt()).toBeNull();
    }
  });
  it("reclaims on spent-after-run, truncated body/unblinding error, and waits on pending/unanswered", async () => {
    const h1 = mk();
    await h1.seed();
    h1.st.ans = { ranThen: new C.MintOperationError(11001, "spent") };
    expect(Exit.isFailure(await h1.swap())).toBe(true);
    expect(await h1.attempt()).toBeNull();
    expect(secs(await h1.proofs(), "available")).toEqual(["keep@65", "send@1"]);
    for (const err of [
      new C.HttpResponseError("bad json", 200),
      new Error("unblinding failed"),
    ]) {
      const h = mk();
      await h.seed();
      h.st.ans = { ranThen: err };
      await h.swap();
      expect(await h.attempt()).toContain("in-1");
      await h.select();
      expect(await h.attempt()).toBeNull();
      expect(secs(await h.proofs(), "available")).toEqual([
        "keep@65",
        "send@1",
      ]);
    }
    for (const kind of ["pending", "unanswered"] as const) {
      const h = mk();
      const set = kind === "pending" ? h.pending : h.silent;
      await h.seed();
      h.st.ans = "lose";
      await h.swap();
      set.add("in-1");
      h.st.ans = "answer";
      const other = await h.swap("in-2");
      assert(Exit.isSuccess(other));
      expect(await h.attempt()).toContain("in-1");
      expect(secs(await h.proofs(), "available")).toEqual(["in-1"]);
      set.delete("in-1");
      await h.select();
      expect(H.secretsOf(other.value.send)).toEqual(["send@66"]);
      expect(secs(await h.proofs(), "available")).toEqual([
        "keep@65",
        "send@1",
      ]);
    }
  });
});
