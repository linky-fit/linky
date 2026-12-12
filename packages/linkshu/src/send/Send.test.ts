import * as C from "@cashu/cashu-ts";
import { Amount, MintUrl, P2pkPubkey } from "../domain";
import * as H from "../testing/harness";
import { decodeTokenText, parseTokenText } from "../token/codec";
import { planSendMint, rankSendMints, Send, SendDraft } from "./Send";

const mint = MintUrl.make("https://mint.example");
const cKey = H.counterKeyOf(mint);
const src = [H.proof(4, "a1"), H.proof(2, "a2"), H.proof(8, "b1")];
const feeKs = (ppk: number, denoms?: number[]) => {
  if (!denoms) return H.feeKeyset(ppk);
  const ks = new C.Keyset(H.KEYSET_HEX, "sat", true, ppk);
  ks.keys = Object.fromEntries(denoms.map((a) => [a, H.PUBKEY_HEX]));
  return ks;
};
const draft = (
  amount: number,
  produceAs: "issued" | "pending" = "issued",
  extra: { includeRecipientFee?: true; lockTo?: P2pkPubkey } = {},
) => new SendDraft({ mint, amount: Amount.make(amount), produceAs, ...extra });
const pSecs = (
  ps: Parameters<typeof H.proofsIn>[0],
  st: Parameters<typeof H.proofsIn>[1],
) => H.secretsOf(H.proofsIn(ps, st));
interface Call {
  amount: number;
  secrets: string[];
  sendC: number;
  keepC: number;
  includeFees?: true;
}
const mk = async (
  a: {
    keysets?: C.Keyset[];
    send?: (c: Call) => Promise<C.SendResponse>;
    swapPlan?: H.SwapPlan;
    stateOf?: (s: string) => H.ProofStateName;
    restore?: () => Promise<{
      proofs: C.Proof[];
      lastCounterWithSignature?: number;
    }>;
    nut11?: boolean;
    proofs?: C.Proof[];
  } = {},
) => {
  const calls: Call[] = [];
  const restores: Array<{ start: number; count: number }> = [];
  const outCfgs: Array<C.OutputConfig | undefined> = [];
  const wallet = H.fakeWallet({
    keyChain: H.fakeKeyChain(a.keysets),
    ...(a.swapPlan ? { swapPlan: a.swapPlan } : {}),
    ...(a.nut11 !== undefined
      ? {
          getMintInfo: () =>
            H.fakeMintInfo(true, { "11": { supported: Boolean(a.nut11) } }),
        }
      : {}),
    checkProofsStates: H.answerProofStates(a.stateOf),
    send: (amt, ps, cfg, out) => {
      outCfgs.push(out);
      const c: Call = {
        amount: typeof amt === "number" ? amt : -1,
        secrets: ps.map((e) => e.secret),
        sendC: out?.send.type === "deterministic" ? out.send.counter : -1,
        keepC: out?.keep?.type === "deterministic" ? out.keep.counter : -1,
        ...(cfg?.includeFees ? { includeFees: true } : {}),
      };
      calls.push(c);
      return a.send ? a.send(c) : Promise.reject(new Error("no send"));
    },
    restore: (start, count) => {
      restores.push({ start, count });
      return a.restore ? a.restore() : Promise.reject(new Error("no restore"));
    },
  });
  const r = H.makeSvcRunner(Send, Send.layerWithoutDependencies, {
    wallets: { [mint]: wallet },
  });
  await r.seed(mint, a.proofs ?? src);
  return {
    ...r,
    calls,
    restores,
    outCfgs,
    send: (d: SendDraft) => r.call((s) => s.send(d)),
    sendErr: (d: SendDraft) => r.callErr((s) => s.send(d)),
  };
};

describe("Send.send", () => {
  it("swaps with disjoint counter blocks, books transfer/change/spent, redacts events, and keeps v2 keysets", async () => {
    const h = await mk({
      send: async () => ({
        keep: [H.proof(4, "a1"), H.proof(4, "k1")],
        send: [H.proof(4, "s1"), H.proof(1, "s2")],
      }),
    });
    await h.seed("https://other.example", [H.proof(16, "o1")]);
    const rec = await h.send(draft(5));
    const ps = await h.proofs();
    expect(rec).toMatchObject({
      mint,
      unit: "sat",
      amount: 5,
      changeAmount: 8,
      feePaid: 1,
    });
    expect(parseTokenText(rec.tokenText)?.amount).toBe(5);
    expect(h.calls).toEqual([
      { amount: 5, secrets: ["a1", "a2", "b1"], sendC: 1, keepC: 65 },
    ]);
    expect(await h.kvGet(cKey)).toBe("66");
    expect(pSecs(ps, "available")).toEqual(["a1", "k1", "o1"]);
    expect(pSecs(ps, "spent")).toEqual(["a2", "b1"]);
    expect(pSecs(ps, "handedOut")).toEqual(["s1", "s2"]);
    expect(await h.ops()).toMatchObject([
      { id: rec.operationId, kind: "send", status: "issued", amount: 5 },
    ]);
    expect(h.events.map((e) => e._tag)).toEqual([
      "CounterAdvanced",
      "OperationChanged",
      "ProofsChanged",
      "ProofsChanged",
      "ProofsChanged",
      "OperationSucceeded",
    ]);
    const ser = JSON.stringify(h.events);
    expect(ser).not.toContain("cashu");
    expect(ser).not.toContain("s1");
    const v2 = "01" + "ab".repeat(32);
    const h2 = await mk({
      send: async () => ({
        keep: [],
        send: [H.proof(4, "s1", v2), H.proof(2, "s2", v2)],
      }),
    });
    const r2 = await h2.send(draft(6, "pending"));
    expect(decodeTokenText(r2.tokenText)).toBeNull();
    expect(decodeTokenText(r2.tokenText, [v2])?.proofs).toEqual(r2.proofs);
  });
  it("keeps spent knowledge on swap failure, checks fees pre-flight, and forwards includeFees", async () => {
    const h1 = await mk({
      stateOf: (s) => (s === "b1" ? "SPENT" : "UNSPENT"),
      send: H.failNet,
    });
    expect((await h1.sendErr(draft(5)))._tag).toBe("MintUnreachable");
    const ps1 = await h1.proofs();
    expect(pSecs(ps1, "spent")).toEqual(["b1"]);
    expect(pSecs(ps1, "available")).toEqual(["a1", "a2"]);
    const hFee = await mk({ keysets: [feeKs(1000, [1])] });
    expect(await hFee.sendErr(draft(3))).toMatchObject({
      _tag: "AmountConsumedByFee",
      amount: 3,
      fee: 3,
    });
    expect(hFee.calls).toEqual([]);
    const hLow = await mk({ keysets: [feeKs(1000)] });
    const dInc = draft(14, "pending", { includeRecipientFee: true });
    expect(await hLow.sendErr(dInc)).toMatchObject({
      _tag: "InsufficientFunds",
      available: 14,
    });
    expect(hLow.calls).toEqual([]);
    const h3 = await mk({
      keysets: [feeKs(100)],
      send: () => Promise.reject(new Error("down")),
    });
    const r3 = await h3.sendErr(
      draft(1, "pending", { includeRecipientFee: true }),
    );
    expect(r3._tag).toBe("MintRejected");
    expect(h3.calls).toMatchObject([{ amount: 1, includeFees: true }]);
  });
  it("reclaims lost swap outputs on retry and recovers/bounds counter collisions", async () => {
    let ran = false;
    const hLost = await mk({
      proofs: [H.proof(4, "a1")],
      send: () =>
        ran
          ? Promise.resolve({ keep: [], send: [H.proof(4, "s1")] })
          : ((ran = true), H.failNet()),
      swapPlan: { send: [4], keep: [] },
      stateOf: (s) => (ran && s === "a1" ? "SPENT" : "UNSPENT"),
      restore: async () => ({
        proofs: [H.proof(4, "lost")],
        lastCounterWithSignature: 1,
      }),
    });
    expect((await hLost.sendErr(draft(4)))._tag).toBe("MintUnreachable");
    expect((await hLost.send(draft(4))).amount).toBe(4);
    const ps = await hLost.proofs();
    expect(hLost.restores).toEqual([{ start: 1, count: 1 }]);
    expect(pSecs(ps, "spent")).toEqual(["a1", "lost"]);
    expect(pSecs(ps, "handedOut")).toEqual(["s1"]);
    expect(hLost.events).toContainEqual(
      expect.objectContaining({
        _tag: "ProofsChanged",
        to: "available",
        reason: "swap-reclaim",
      }),
    );
    for (const col of [
      new C.MintOperationError(
        11005,
        "outputs have already been signed before",
      ),
      new C.MintOperationError(11008, "Duplicate outputs"),
    ]) {
      const h = await mk({
        send: (c) =>
          c.sendC < 40
            ? Promise.reject(col)
            : Promise.resolve({
                keep: [H.proof(9, "k1")],
                send: [H.proof(4, "s1")],
              }),
        restore: async () => ({ proofs: [], lastCounterWithSignature: 39 }),
      });
      await h.send(draft(4));
      expect(h.calls.map((c) => c.sendC)).toEqual([1, 40]);
      expect(await h.kvGet(cKey)).toBe("105");
    }
    const hBound = await mk({
      send: () => H.failMint(11008, "Duplicate outputs"),
      restore: async () => ({ proofs: [] }),
    });
    expect(await hBound.sendErr(draft(4))).toMatchObject({
      _tag: "MintRejected",
      code: 11008,
    });
    expect(hBound.calls.map((c) => c.sendC)).toEqual([1, 129, 257, 385, 513]);
    expect((await hBound.proofs()).every((p) => p.state === "available")).toBe(
      true,
    );
  });
  it("supports lockTo with NUT-11, refuses mints without NUT-11, and ranks send mints", async () => {
    const lockTo = P2pkPubkey.make(
      "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
    );
    const ld = draft(5, "pending", { lockTo });
    const hOk = await mk({
      nut11: true,
      send: async () => ({
        keep: [H.proof(8, "k1")],
        send: [H.proof(4, "l1"), H.proof(1, "l2")],
      }),
    });
    expect((await hOk.send(ld)).lockTo).toBe(lockTo);
    expect(hOk.outCfgs).toEqual([
      {
        send: { type: "p2pk", options: { pubkey: lockTo } },
        keep: { type: "deterministic", counter: 1 },
      },
    ]);
    expect(await hOk.kvGet(cKey)).toBe("2");
    const hNo = await mk({ nut11: false });
    expect((await hNo.sendErr(ld))._tag).toBe("LockingUnsupported");
    expect(hNo.outCfgs).toEqual([]);
    expect((await hNo.proofs()).every((p) => p.state === "available")).toBe(
      true,
    );
    const [main, big, small] = [
      "https://main.mint",
      "https://big.foreign",
      "https://small.foreign",
    ].map((u) => MintUrl.make(u));
    const balances = [
      { amount: 50, mint: main },
      { amount: 200, mint: big },
      { amount: 80, mint: small },
    ];
    expect(
      rankSendMints({
        balances,
        amount: 40,
        isPreferredMint: (m) => m === main,
      }),
    ).toEqual([big, small, main]);
    expect(
      [500, 0, Number.NaN].map((amount) => planSendMint({ balances, amount })),
    ).toEqual([null, null, null]);
    expect(
      planSendMint({
        balances: [
          { amount: 100, mint: MintUrl.make("https://Mint.Example.com") },
          { amount: 80, mint: MintUrl.make("https://mint.example.com") },
          { amount: 50, mint: MintUrl.make("https://foreign.example") },
        ],
        amount: 40,
        isPreferredMint: (m) => m.toLowerCase() === "https://mint.example.com",
      }),
    ).toBe("https://foreign.example");
  });
});
