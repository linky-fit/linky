import { type Proof as CashuProof } from "@cashu/cashu-ts";
import { MintUrl, OperationId, type TokenText } from "../domain";
import type { OperationStatus } from "../ports";
import * as H from "../testing/harness";
import { Validation } from "./Validation";

const mint = MintUrl.make("https://mint.example");
const other = MintUrl.make("https://other.example");
const [a1, a2, b1, z1, o1] = [
  H.proof(4, "sec-a1"),
  H.proof(2, "sec-a2"),
  H.proof(8, "sec-b1"),
  H.proof(3, "sec-z1"),
  H.proof(16, "sec-o1"),
];
const tokA = H.encodeV4(mint, [a1, a2]);
const tokB = H.encodeV4(mint, [b1]);
const mk = (st?: (s: string) => H.ProofStateName) => {
  const r = H.makeSvcRunner(Validation, Validation.layerWithoutDependencies, {
    wallets: {
      [mint]: H.fakeWallet({ checkProofsStates: H.answerProofStates(st) }),
    },
  });
  const seedSend = async (
    status: OperationStatus,
    tok: TokenText,
    ps: CashuProof[],
  ) => {
    const amt = ps.reduce((s, e) => s + e.amount.toNumber(), 0);
    const op = await r.seedOp("send", status, mint, tok, amt);
    await r.seed(mint, ps, "handedOut", op.id);
    return op;
  };
  const opSt = async (id: OperationId) =>
    (await r.ops()).find((o) => o.id === id)?.status;
  return { ...r, seedSend, opSt };
};

describe("Validation", () => {
  it("checkAll marks spent proofs, ignores held/pending, and reports unreachable mints", async () => {
    const h = mk((s) => (s === "sec-z1" ? "SPENT" : "UNSPENT"));
    await h.seed(mint, [a1, a2, b1, z1]);
    await h.seed(other, [o1]);
    const res = await h.call((v) => v.checkAll);
    const ps = await h.proofs();
    expect(res.checkedProofs).toBe(4);
    expect(res.markedSpent.map((e) => e.amount)).toEqual([3]);
    expect(res.unavailableMints).toEqual([other]);
    expect(H.stateOf(ps, "sec-z1")).toBe("spent");
    expect(H.stateOf(ps, "sec-o1")).toBe("available");
    expect(H.proofsIn(ps, "available")).toHaveLength(4);
    const ser = JSON.stringify(h.events);
    expect(ser).not.toContain("cashu");
    expect(ser).not.toContain("sec-a1");
    expect(h.events).toContainEqual(
      expect.objectContaining({
        _tag: "ProofsChanged",
        from: "available",
        to: "spent",
        amount: 3,
        reason: "validation",
      }),
    );
    const hHeld = mk();
    await hHeld.seed(mint, [b1], "held", null);
    await hHeld.seed(mint, [a1], "held", OperationId.make("melt-1"));
    expect((await hHeld.call((v) => v.checkAll)).checkedProofs).toBe(0);
    expect((await hHeld.proofs()).map((p) => p.state)).toEqual([
      "held",
      "held",
    ]);
    const hPend = mk((s) => (s === "sec-a1" ? "PENDING" : "SPENT"));
    await hPend.seed(mint, [a1, a2]);
    const rPend = await hPend.call((v) => v.checkAll);
    expect(rPend.markedSpent.map((e) => e.amount)).toEqual([2]);
    expect(H.stateOf(await hPend.proofs(), "sec-a1")).toBe("available");
  });
  it("checkTransfer & checkIssued close fully spent sends and leave partial/unspent sends issued", async () => {
    const h1 = mk(() => "SPENT");
    const op1 = await h1.seedSend("issued", tokA, [a1, a2]);
    expect((await h1.call((v) => v.checkTransfer(op1.id))).status).toBe(
      "spent",
    );
    expect((await h1.proofs()).map((p) => p.state)).toEqual(["spent", "spent"]);
    expect(await h1.opSt(op1.id)).toBe("done");
    expect(h1.events).toContainEqual(
      expect.objectContaining({
        _tag: "OperationChanged",
        kind: "send",
        from: "issued",
        to: "done",
        reason: "claimed",
      }),
    );
    const h2 = mk((s) => (s === "sec-b1" ? "SPENT" : "UNSPENT"));
    const sA = await h2.seedSend("issued", tokA, [a1, a2]);
    const sB = await h2.seedSend("issued", tokB, [b1]);
    expect((await h2.call((v) => v.checkIssued)).claimed).toMatchObject([
      { operationId: sB.id, amount: 8 },
    ]);
    expect(await h2.opSt(sA.id)).toBe("issued");
    expect(await h2.opSt(sB.id)).toBe("done");
    expect(H.stateOf(await h2.proofs(), "sec-a1")).toBe("handedOut");
    const h3 = mk((s) => (s === "sec-a1" ? "SPENT" : "UNSPENT"));
    const s3 = await h3.seedSend("issued", tokA, [a1, a2]);
    expect((await h3.call((v) => v.checkIssued)).claimed).toEqual([]);
    expect(await h3.opSt(s3.id)).toBe("issued");
    const ps3 = await h3.proofs();
    expect(H.stateOf(ps3, "sec-a1")).toBe("spent");
    expect(H.stateOf(ps3, "sec-a2")).toBe("handedOut");
  });
  it("inspectProofStates snapshots unspent proofs without mutating them or leaking secrets", async () => {
    const h = mk((s) =>
      s === "sec-a2" ? "PENDING" : s === "sec-b1" ? "SPENT" : "UNSPENT",
    );
    await h.seed(mint, [a1, a2]);
    await h.seed(mint, [b1], "held", null);
    await h.seed(mint, [z1], "spent");
    await h.seed(other, [o1]);
    const res = await h.call((v) => v.inspectProofStates);
    const ps = await h.proofs();
    const idOf = (s: string) => ps.find((p) => p.secret === s)?.id;
    expect(res).toEqual([
      { proofId: idOf("sec-a1"), state: "unspent" },
      { proofId: idOf("sec-a2"), state: "pending" },
      { proofId: idOf("sec-b1"), state: "spent" },
      { proofId: idOf("sec-o1"), state: "unknown" },
    ]);
    expect(ps.map((p) => p.state)).toEqual([
      "available",
      "available",
      "held",
      "spent",
      "available",
    ]);
    expect(JSON.stringify(h.events)).not.toContain("sec-a1");
  });
});
