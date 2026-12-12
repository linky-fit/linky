import {
  createP2PKsecret,
  type Keyset,
  type Proof as CashuProof,
} from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import * as D from "../domain";
import { makeNewOperation } from "../internal/core";
import type { LoadedWallet } from "../mint/Mints";
import type { OperationStatus, ProofState } from "../ports";
import { Receive, ReceiveDraft } from "../receive/Receive";
import * as H from "../testing/harness";
import { ImportProofDraft, LegacyTokenRow, Tokens } from "./Tokens";

const mint = D.MintUrl.make("https://mint.example");
const sat = D.CurrencyUnit.make("sat");
const tok = (...ps: CashuProof[]) => H.encodeV4(mint, ps);
const psA = [H.proof(4, "sec-a1"), H.proof(2, "sec-a2")];
const tokA = tok(...psA);
const tokB = tok(H.proof(8, "sec-b1"));
const swapped = [H.proof(4, "fresh-1"), H.proof(1, "fresh-2")];
const encSpent = Schema.encodeSync(Schema.fromJsonString(D.TokenAlreadySpent));
const rejJson = Schema.encodeSync(Schema.fromJsonString(D.MintRejected))(
  new D.MintRejected({ mint, code: 20003, detail: "keyset inactive" }),
);
const mk = (
  a: {
    keysets?: Keyset[];
    receive?: (t: string) => Promise<CashuProof[]>;
    checkProofsStates?: LoadedWallet["checkProofsStates"];
  } = {},
) => {
  let calls = 0;
  const wallet = H.fakeWallet({
    keyChain: H.fakeKeyChain(a.keysets),
    checkProofsStates: a.checkProofsStates ?? H.answerProofStates(),
    ...H.fakeReceiveSwap(
      (t) => ((calls += 1), (a.receive ?? (async () => swapped))(t)),
    ),
  });
  const r = H.makeSvcRunner(Tokens, Tokens.layerWithoutDependencies, {
    wallet,
  });
  const opOf = async (id: D.OperationId) =>
    (await r.ops()).find((o) => o.id === id);
  return { ...r, opOf, calls: () => calls };
};
const SEND_STATUSES: ReadonlyArray<OperationStatus> = [
  "issued",
  "pending",
  "externalized",
  "done",
  "returned",
];
const runMatrix = async (
  op: (
    t: Tokens["Service"],
    id: D.OperationId,
  ) => Effect.Effect<void, { readonly _tag: string }>,
) => {
  const h = mk();
  const out = [];
  for (const from of SEND_STATUSES) {
    const sec = `sec-${from}`;
    const tr = await h.seedOp("send", from, mint, tok(H.proof(2, sec)), 2);
    const ps: ProofState =
      from === "externalized"
        ? "externalized"
        : from === "done" || from === "returned"
          ? "spent"
          : "handedOut";
    await h.seed(mint, [H.proof(2, sec)], ps, tr.id);
    const res = await h.callRes((t) => op(t, tr.id));
    out.push([
      from,
      Result.isSuccess(res) ? (await h.opOf(tr.id))?.status : res.failure._tag,
      H.stateOf(await h.proofs(), sec),
    ] as const);
  }
  return out;
};

describe("Tokens", () => {
  it("computes balances, enforces send transitions, and serializes forget vs resumeDeferred", async () => {
    const h1 = mk();
    await h1.seed("https://mint.one", [H.proof(4, "a"), H.proof(2, "b")]);
    await h1.seed("https://mint.two", [H.proof(5, "c")]);
    const b1 = await h1.call((t) => t.balances);
    expect([b1.total, b1.spendable]).toEqual([11, 6]);
    const h2 = mk();
    for (const [amt, s, st] of [
      [4, "a", "available"],
      [8, "b", "held"],
      [16, "c", "handedOut"],
      [32, "d", "externalized"],
      [64, "e", "spent"],
    ] as const)
      await h2.seed(mint, [H.proof(amt, s)], st);
    const b2 = await h2.call((t) => t.balances);
    expect([b2.total, b2.spendable]).toEqual([4, 4]);
    const inv = "InvalidTransferTransition";
    const tail = [
      ["done", inv, "spent"],
      ["returned", inv, "spent"],
    ];
    expect(await runMatrix((t, id) => t.markIssued(id))).toEqual([
      ["issued", inv, "handedOut"],
      ["pending", "issued", "handedOut"],
      ["externalized", inv, "externalized"],
      ...tail,
    ]);
    expect(await runMatrix((t, id) => t.markExternalized(id))).toEqual([
      ["issued", "externalized", "externalized"],
      ["pending", "externalized", "externalized"],
      ["externalized", inv, "externalized"],
      ...tail,
    ]);
    expect(await runMatrix((t, id) => t.forget(id))).toEqual([
      ["issued", "done", "handedOut"],
      ["pending", "done", "handedOut"],
      ["externalized", "done", "externalized"],
      ...tail,
    ]);
    for (const [status, forgotten] of [
      ["pending", "done"],
      ["received", inv],
    ] as const) {
      const loading = Effect.runSync(
        Deferred.make<LoadedWallet, D.MintUnreachable>(),
      );
      const stalls = { now: false };
      const wallet = H.fakeWallet({
        checkProofsStates: H.answerProofStates(),
        ...H.fakeReceiveSwap(async () => swapped),
      });
      const down = new D.MintUnreachable({ mint, detail: "down" });
      const env = H.makeBaseEnv({
        get: () => (stalls.now ? Deferred.await(loading) : Effect.fail(down)),
      });
      const layer = Layer.mergeAll(
        Tokens.layerWithoutDependencies,
        Receive.layerWithoutDependencies,
      ).pipe(Layer.provideMerge(env.layer));
      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          yield* TestClock.setTime(1_700_000_000_000);
          const def = yield* Effect.flip(
            (yield* Receive).receive(new ReceiveDraft({ text: tokA })),
          );
          assert(def._tag === "ReceiveDeferred");
          stalls.now = true;
          const pass = yield* Effect.forkChild(
            (yield* Receive).resumeDeferred(),
          );
          yield* H.settlePromises;
          const fgt = yield* Effect.forkChild(
            Effect.result((yield* Tokens).forget(def.operationId)),
          );
          yield* H.settlePromises;
          const waited = fgt.pollUnsafe() === undefined;
          yield* status === "pending"
            ? Deferred.fail(loading, down)
            : Deferred.succeed(loading, wallet);
          return {
            waited,
            results: yield* Fiber.join(pass),
            fgtRes: yield* H.runOnTestClock(Fiber.join(fgt), "500 millis"),
          };
        }).pipe(Effect.provide(TestClock.layer()), Effect.provide(layer)),
      );
      assert(Exit.isSuccess(exit));
      const { waited, results, fgtRes } = exit.value;
      expect(waited).toBe(true);
      expect(results.map((r) => r.status)).toEqual([status]);
      expect(Result.isSuccess(fgtRes) ? "done" : fgtRes.failure._tag).toBe(
        forgotten,
      );
    }
  });
  it("returnToWallet re-receives sends, handles P2PK, spent/rejected sends, and failed receives", async () => {
    const retSeed = async (
      h: ReturnType<typeof mk>,
      kind: "send" | "receive",
      status: OperationStatus,
      err: string | null = null,
    ) => {
      const tr = await h.seedOp(kind, status, mint, tokA, 6, err);
      if (kind === "send")
        await h.seed(
          mint,
          psA,
          status === "externalized" ? "externalized" : "handedOut",
          tr.id,
        );
      return { tr, res: await h.callRes((t) => t.returnToWallet(tr.id)) };
    };
    for (const status of ["issued", "externalized"] as const) {
      const h = mk();
      const { tr, res } = await retSeed(h, "send", status);
      assert(res._tag === "Success");
      expect(res.success.amount).toBe(5);
      expect(H.secretsOf(H.proofsIn(await h.proofs(), "available"))).toEqual([
        "fresh-1",
        "fresh-2",
      ]);
      expect(await h.opOf(tr.id)).toMatchObject({
        status: "returned",
        error: null,
      });
      expect(JSON.stringify(h.events)).not.toContain("cashu");
    }
    const ownerKey = D.P2pkUnlockingKey.make("0".repeat(63) + "1");
    const locked = tok({
      ...H.proof(6, ""),
      secret: createP2PKsecret(D.p2pkPubkeyOf(ownerKey)),
    });
    const hPk = mk();
    const trPk = await hPk.seedOp(
      "receive",
      "failed",
      mint,
      locked,
      6,
      rejJson,
    );
    expect((await hPk.callErr((t) => t.returnToWallet(trPk.id)))._tag).toBe(
      "TokenLocked",
    );
    expect(
      (
        await hPk.call((t) =>
          t.returnToWallet(trPk.id, { unlockingKey: ownerKey }),
        )
      ).amount,
    ).toBe(5);
    const hSpent = mk({ receive: () => H.failMint(11001, "spent") });
    const rSpent = await retSeed(hSpent, "send", "issued");
    assert(rSpent.res._tag === "Failure");
    expect(rSpent.res.failure._tag).toBe("TokenAlreadySpent");
    expect((await hSpent.opOf(rSpent.tr.id))?.status).toBe("done");
    const hRej = mk({ receive: () => H.failMint(20003, "inactive") });
    const rRej = await retSeed(hRej, "send", "externalized");
    assert(rRej.res._tag === "Failure");
    expect((await hRej.opOf(rRej.tr.id))?.status).toBe("externalized");
    for (const [checkProofsStates, tag] of [
      [H.answerProofStates(() => "SPENT"), "TokenAlreadySpent"],
      [H.failNet, "MintUnreachable"],
    ] as const) {
      const h = mk({ checkProofsStates });
      const r = await retSeed(h, "receive", "failed", rejJson);
      assert(r.res._tag === "Failure");
      expect([r.res.failure._tag, h.calls()]).toEqual([tag, 0]);
    }
  });
  it("imports proofs, ingests legacy rows, and reclaims unspent handed-out proofs", async () => {
    const imp = (p: CashuProof, state: ProofState = "available") =>
      new ImportProofDraft({
        mint,
        unit: sat,
        keysetId: D.KeysetId.make(p.id),
        amount: D.Amount.make(p.amount.toNumber()),
        secret: p.secret,
        C: p.C,
        dleq: null,
        state,
        operationId: null,
      });
    const hImp = mk();
    const impCall = (ds: ReadonlyArray<ImportProofDraft>) =>
      hImp.call((t) => t.importProofs(ds));
    expect(
      await impCall([
        imp(H.proof(4, "sec-a1")),
        imp(H.proof(8, "sec-b1"), "handedOut"),
      ]),
    ).toBe(2);
    expect(
      await impCall([imp(H.proof(4, "sec-a1")), imp(H.proof(16, "sec-c1"))]),
    ).toBe(1);
    expect(JSON.stringify(hImp.events)).not.toContain("sec-a1");
    const legRow = (
      id: string,
      tokenText: D.TokenText,
      state: LegacyTokenRow["state"],
      error: string | null = null,
    ) =>
      new LegacyTokenRow({
        id,
        originalTokenText: tokenText,
        tokenText,
        state,
        error,
        createdAt: D.UnixSeconds.make(1_600_000_000),
      });
    const hL1 = mk();
    const spentErr = encSpent(new D.TokenAlreadySpent({ mint }));
    const rep1 = await hL1.call((t) =>
      t.ingestLegacyRows([
        legRow("pending", tokA, "pending"),
        legRow("accepted", tokB, "accepted"),
        legRow("issued", tok(H.proof(16, "sec-c1")), "issued"),
        legRow("externalized", tok(H.proof(32, "sec-d1")), "externalized"),
        legRow("spent", tok(H.proof(64, "sec-e1")), "error", spentErr),
        legRow("rejected", tok(H.proof(128, "sec-f1")), "error", rejJson),
        legRow("broken", D.TokenText.make("cashuBnotatoken"), "accepted"),
      ]),
    );
    expect(rep1).toMatchObject({ ingestedRows: 5, proofs: 5 });
    const ps1 = await hL1.proofs();
    const s1 = ["sec-a1", "sec-b1", "sec-c1", "sec-d1", "sec-e1", "sec-f1"];
    expect(s1.map((s) => H.stateOf(ps1, s))).toEqual([
      undefined,
      "available",
      "handedOut",
      "externalized",
      "spent",
      "available",
    ]);
    const hL2 = mk();
    const melt = await Effect.runPromise(
      hL2.storage.operations.insert(
        makeNewOperation({
          kind: "melt",
          status: "pending",
          mint,
          unit: sat,
          keysetId: D.KeysetId.make(H.KEYSET_HEX),
          amount: D.Amount.make(5),
          feeReserve: D.NonNegativeAmount.make(1),
          inputsTotal: D.Amount.make(6),
          quoteId: D.QuoteId.make("quote-1"),
          invoice: D.Bolt11Invoice.make("lnbc50n1test"),
          createdAt: D.UnixSeconds.make(1_700_000_000),
        }),
      ),
    );
    await hL2.seed(
      mint,
      [...psA, H.proof(8, "sec-b1"), H.proof(16, "sec-c1")],
      "held",
    );
    await hL2.call((t) =>
      t.ingestLegacyRows([
        legRow("linked", tokA, "reserved"),
        legRow("orphan", tokB, "reserved"),
      ]),
    );
    const ps2 = await hL2.proofs();
    const stOp = (s: string) => {
      const p = ps2.find((x) => x.secret === s);
      return [p?.state, p?.operationId];
    };
    expect(["sec-a1", "sec-b1", "sec-c1"].map(stOp)).toEqual([
      ["held", melt.id],
      ["available", null],
      ["held", null],
    ]);
    const hL3 = mk();
    await hL3.seed(mint, [H.proof(8, "sec-b1")], "spent");
    const rows3 = [
      legRow("known", tokB, "accepted"),
      legRow("fresh", tok(H.proof(256, "sec-g1")), "issued"),
    ];
    expect(
      (await hL3.call((t) => t.ingestLegacyRows(rows3))).ingestedRows,
    ).toBe(1);
    expect(
      (await hL3.call((t) => t.ingestLegacyRows(rows3))).ingestedRows,
    ).toBe(0);
    const hRec = mk({
      receive: async () => [H.proof(16, "r-fresh"), H.proof(4, "r-change")],
      checkProofsStates: async (ps) =>
        (
          await H.answerProofStates((s) =>
            s === "claimed" ? "SPENT" : s === "pending" ? "PENDING" : "UNSPENT",
          )(ps)
        ).filter((st) => st.Y !== "unknown"),
    });
    const closed = await hRec.seedOp("send", "done", mint, tokA, 8);
    await hRec.seed(mint, [H.proof(8, "closed")], "handedOut", closed.id);
    const nfc = await hRec.seedOp("send", "externalized", mint, tokB, 10);
    await hRec.seed(
      mint,
      [H.proof(8, "nfc"), H.proof(2, "claimed")],
      "externalized",
      nfc.id,
    );
    await hRec.seed(
      mint,
      [H.proof(8, "orphan"), H.proof(2, "pending"), H.proof(2, "unknown")],
      "handedOut",
    );
    await hRec.seed(mint, [H.proof(8, "held")], "held");
    await hRec.seed(mint, [H.proof(16, "keep")], "available");
    const ids = (await hRec.proofs())
      .filter((p) => p.state !== "available")
      .map((p) => p.id);
    const rep = await hRec.call((t) => t.reclaim(ids));
    expect(rep.reclaimedAmount).toBe(20);
    expect(rep.reclaimedProofs).toHaveLength(3);
    expect(rep.spentProofs).toHaveLength(1);
    expect(rep.unresolvedProofs).toHaveLength(3);
    expect(H.amountIn(await hRec.proofs(), "available")).toBe(36);
    expect((await hRec.opOf(closed.id))?.status).toBe("returned");
    expect((await hRec.opOf(nfc.id))?.status).toBe("returned");
    const hRace = mk({ receive: () => H.failMint(11001, "spent") });
    await hRace.seed(mint, psA, "handedOut");
    const raceIds = (await hRace.proofs()).map((p) => p.id);
    expect(
      (await hRace.call((t) => t.reclaim(raceIds))).unresolvedProofs,
    ).toHaveLength(2);
    const hOff = mk({
      checkProofsStates: (ps) =>
        ps.some((p) => p.secret === "offline")
          ? H.failNet()
          : H.answerProofStates()(ps),
    });
    await hOff.seed(mint, [H.proof(8, "offline")], "externalized");
    await hOff.seed("https://other-mint.example", psA, "handedOut");
    const offIds = (await hOff.proofs()).map((p) => p.id);
    expect((await hOff.call((t) => t.reclaim(offIds))).reclaimedAmount).toBe(5);
    expect((await hOff.call((t) => t.reclaim(offIds))).reclaimedAmount).toBe(0);
    expect(hOff.calls()).toBe(1);
  });
});
