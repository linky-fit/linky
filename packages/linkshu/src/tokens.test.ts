import * as C from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import * as Codec from "./codec";
import * as D from "./domain";
import { makeNewOperation, type LoadedWallet } from "./internal/core";
import { Receive, ReceiveDraft } from "./receive";
import * as H from "./testing/harness";
import { ImportProofDraft, LegacyTokenRow, Tokens, Validation } from "./tokens";

const mint = H.TEST_MINT;
const other = D.MintUrl.make("https://other.example");
const tok = (...ps: C.Proof[]) => H.encodeV4(mint, ps);
const psA = [H.proof(4, "sec-a1"), H.proof(2, "sec-a2")];
const tokA = tok(...psA);
const tokB = tok(H.proof(8, "sec-b1"));
const swapped = [H.proof(4, "fresh-1"), H.proof(1, "fresh-2")];
const encSpent = Schema.encodeSync(Schema.fromJsonString(D.TokenAlreadySpent));
const rejJson = Schema.encodeSync(Schema.fromJsonString(D.MintRejected))(
  new D.MintRejected({ mint, code: 20003, detail: "keyset inactive" }),
);

describe("token codec", () => {
  const b64u = (j: string) => Buffer.from(j).toString("base64url");
  const V1 = "009a1f293253e41e";
  const V2 =
    "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104";
  const HEX_C = "02" + "cd".repeat(32);
  const v3 = (
    proofs: ReadonlyArray<Record<string, unknown>>,
    extra: { mint?: string; unit?: string; memo?: string } = {},
  ) =>
    "cashuA" +
    b64u(
      JSON.stringify({
        token: [{ mint: extra.mint ?? mint, proofs }],
        ...extra,
      }),
    );
  const v4 = (id: string) =>
    C.getEncodedToken({
      mint,
      unit: "sat",
      proofs: [
        { id, amount: C.Amount.from(21), secret: "test-secret", C: HEX_C },
      ],
    });

  it("decodes v3/v4, normalizes legacy bundles, extracts tokens, and reads secrets", () => {
    const p1 = { id: V1, amount: 21, secret: "secret", C: HEX_C };
    expect(Codec.decodeTokenText(v3([p1]))).toEqual(
      new Codec.DecodedToken({
        mint,
        unit: H.SAT,
        memo: null,
        proofs: [
          new Codec.Proof({
            id: D.KeysetId.make(V1),
            amount: D.Amount.make(21),
            secret: "secret",
            C: HEX_C,
          }),
        ],
      }),
    );
    for (const memo of ["hi", undefined]) {
      const dec = Codec.decodeTokenText(
        v3([p1], { unit: "sat", ...(memo ? { memo } : {}) }),
      );
      assert(dec !== null);
      expect(Codec.decodeTokenText(Codec.encodeToken(dec))).toEqual(dec);
    }
    const multi =
      "cashuA" +
      b64u(
        JSON.stringify({
          token: [
            {
              mint: "https://a.example",
              proofs: [{ id: V1, amount: 1, secret: "s", C: "c" }],
            },
            {
              mint: "https://b.example",
              proofs: [{ id: V1, amount: 2, secret: "s", C: "c" }],
            },
          ],
        }),
      );
    for (const bad of [
      multi,
      v3([]),
      ...[2.5, 0, -1].map((amount) =>
        v3([{ id: V1, amount, secret: "s", C: "c" }]),
      ),
      v4(V2),
    ])
      expect(Codec.decodeTokenText(bad)).toBeNull();
    const payload = JSON.stringify({
      id: "pay-1",
      mint,
      unit: "sat",
      proofs: [{ id: V2, amount: 21, secret: "test-secret", C: HEX_C }],
    });
    for (const raw of [
      v4(V2),
      v3([{ id: V1, amount: 21, secret: "test-secret", C: HEX_C }]),
      payload,
    ])
      expect(Codec.tokenProofSecrets(raw)).toEqual(new Set(["test-secret"]));
    expect(Codec.parseTokenText(v4(V2))).toEqual(
      new Codec.ParsedToken({
        amount: D.Amount.make(21),
        mint,
        unit: H.SAT,
        memo: null,
      }),
    );
    const LP1 = {
      amount: 2,
      C: "02" + "dd".repeat(32),
      id: V2,
      secret: "fa".repeat(32),
    };
    const LP2 = {
      amount: 3,
      C: "03" + "a7".repeat(32),
      id: V2,
      secret: "5b".repeat(32),
    };
    const leg = JSON.stringify({
      id: "cashu-me-export",
      mint: "https://cashu.cz",
      unit: "sat",
      proofs: [[LP1, LP2]],
    });
    const expLeg =
      "cashuA" +
      b64u(
        JSON.stringify({
          token: [{ mint: "https://cashu.cz", proofs: [LP1, LP2] }],
          unit: "sat",
        }),
      );
    expect([
      Codec.normalizeTokenText(leg),
      Codec.parseTokenText(leg)?.amount,
    ]).toEqual([expLeg, 5]);
    expect(Codec.decodeTokenText(leg)?.proofs.map((p) => p.id)).toEqual([
      V2,
      V2,
    ]);
    const withDleq = JSON.stringify({
      mint: "https://cashu.cz",
      unit: "sat",
      proofs: [{ ...LP1, dleq: { e: "aa", r: "bb", s: "cc" } }],
    });
    const norm = Codec.normalizeTokenText(withDleq);
    assert(norm !== null);
    expect(Buffer.from(norm.slice(6), "base64url").toString()).toContain(
      '"dleq"',
    );
    expect(Codec.parseTokenText(withDleq)?.amount).toBe(2);
    const t3 = v3([{ amount: 21, secret: "secret", C: "c", id: "keyset" }]);
    for (const [input, want] of [
      [`cashu://${t3}`, t3],
      [`web+cashu://${t3}`, t3],
      [encodeURIComponent(`cashu://${t3}`), t3],
      [`CASHUA${t3.slice(6)}`, t3],
      [`check this ${leg} out`, expLeg],
      [
        JSON.stringify({ amountSat: 76, type: "linky.bank_payment_offer" }),
        null,
      ],
    ] as const)
      expect(Codec.extractTokenText(input)).toBe(want);
  });
});

const mkTok = (
  a: {
    keysets?: C.Keyset[];
    receive?: (t: string) => Promise<C.Proof[]>;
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
  return {
    ...r,
    opOf: async (id: D.OperationId) => (await r.ops()).find((o) => o.id === id),
    calls: () => calls,
  };
};
const SEND_STATUSES: ReadonlyArray<D.OperationStatus> = [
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
  const h = mkTok();
  const out = [];
  for (const from of SEND_STATUSES) {
    const sec = `sec-${from}`;
    const tr = await h.seedOp("send", from, mint, tok(H.proof(2, sec)), 2);
    const ps: D.ProofState =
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

describe("Tokens & Validation", () => {
  it("computes balances, enforces send transitions, and serializes forget vs resumeDeferred", async () => {
    const h1 = mkTok();
    await h1.seed("https://mint.one", [H.proof(4, "a"), H.proof(2, "b")]);
    await h1.seed("https://mint.two", [H.proof(5, "c")]);
    const b1 = await h1.call((t) => t.balances);
    expect([b1.total, b1.spendable]).toEqual([11, 6]);
    const h2 = mkTok();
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
      expect([
        waited,
        results.map((r) => r.status),
        Result.isSuccess(fgtRes) ? "done" : fgtRes.failure._tag,
      ]).toEqual([true, [status], forgotten]);
    }
  });

  it("handles returnToWallet, importProofs, ingestLegacyRows, and bulk reclaim", async () => {
    const retSeed = async (
      h: ReturnType<typeof mkTok>,
      kind: "send" | "receive",
      status: D.OperationStatus,
      err: string | null = null,
    ) => {
      const tr = await h.seedOp(kind, status, mint, tokA, 6, { error: err });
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
      const h = mkTok();
      const { tr, res } = await retSeed(h, "send", status);
      assert(res._tag === "Success");
      expect([
        res.success.amount,
        H.secretsOf(H.proofsIn(await h.proofs(), "available")),
      ]).toEqual([5, ["fresh-1", "fresh-2"]]);
      expect(await h.opOf(tr.id)).toMatchObject({
        status: "returned",
        error: null,
      });
      expect(JSON.stringify(h.events)).not.toContain("cashu");
    }
    const ownerKey = D.P2pkUnlockingKey.make("0".repeat(63) + "1");
    const locked = tok({
      ...H.proof(6, ""),
      secret: C.createP2PKsecret(D.p2pkPubkeyOf(ownerKey)),
    });
    const hPk = mkTok();
    const trPk = await hPk.seedOp("receive", "failed", mint, locked, 6, {
      error: rejJson,
    });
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
    const hSpent = mkTok({ receive: () => H.failMint(11001, "spent") });
    const rSpent = await retSeed(hSpent, "send", "issued");
    assert(rSpent.res._tag === "Failure");
    expect([
      rSpent.res.failure._tag,
      (await hSpent.opOf(rSpent.tr.id))?.status,
    ]).toEqual(["TokenAlreadySpent", "done"]);
    const hRej = mkTok({ receive: () => H.failMint(20003, "inactive") });
    const rRej = await retSeed(hRej, "send", "externalized");
    assert(rRej.res._tag === "Failure");
    expect((await hRej.opOf(rRej.tr.id))?.status).toBe("externalized");
    for (const [checkProofsStates, tag] of [
      [H.answerProofStates(() => "SPENT"), "TokenAlreadySpent"],
      [H.failNet, "MintUnreachable"],
    ] as const) {
      const h = mkTok({ checkProofsStates });
      const r = await retSeed(h, "receive", "failed", rejJson);
      assert(r.res._tag === "Failure");
      expect([r.res.failure._tag, h.calls()]).toEqual([tag, 0]);
    }

    const imp = (p: C.Proof, state: D.ProofState = "available") =>
      new ImportProofDraft({
        mint,
        unit: H.SAT,
        keysetId: D.KeysetId.make(p.id),
        amount: D.Amount.make(p.amount.toNumber()),
        secret: p.secret,
        C: p.C,
        dleq: null,
        state,
        operationId: null,
      });
    const hImp = mkTok();
    expect(
      await hImp.call((t) =>
        t.importProofs([
          imp(H.proof(4, "sec-a1")),
          imp(H.proof(8, "sec-b1"), "handedOut"),
        ]),
      ),
    ).toBe(2);
    expect(
      await hImp.call((t) =>
        t.importProofs([imp(H.proof(4, "sec-a1")), imp(H.proof(16, "sec-c1"))]),
      ),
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
    const hL1 = mkTok();
    const rep1 = await hL1.call((t) =>
      t.ingestLegacyRows([
        legRow("pending", tokA, "pending"),
        legRow("accepted", tokB, "accepted"),
        legRow("issued", tok(H.proof(16, "sec-c1")), "issued"),
        legRow("externalized", tok(H.proof(32, "sec-d1")), "externalized"),
        legRow(
          "spent",
          tok(H.proof(64, "sec-e1")),
          "error",
          encSpent(new D.TokenAlreadySpent({ mint })),
        ),
        legRow("rejected", tok(H.proof(128, "sec-f1")), "error", rejJson),
        legRow("broken", D.TokenText.make("cashuBnotatoken"), "accepted"),
      ]),
    );
    expect(rep1).toMatchObject({ ingestedRows: 5, proofs: 5 });
    const ps1 = await hL1.proofs();
    expect(
      ["sec-a1", "sec-b1", "sec-c1", "sec-d1", "sec-e1", "sec-f1"].map((s) =>
        H.stateOf(ps1, s),
      ),
    ).toEqual([
      undefined,
      "available",
      "handedOut",
      "externalized",
      "spent",
      "available",
    ]);

    const hL2 = mkTok();
    const melt = await Effect.runPromise(
      hL2.storage.operations.insert(
        makeNewOperation({
          kind: "melt",
          status: "pending",
          mint,
          unit: H.SAT,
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
    expect(
      ["sec-a1", "sec-b1", "sec-c1"].map((s) => {
        const p = ps2.find((x) => x.secret === s);
        return [p?.state, p?.operationId];
      }),
    ).toEqual([
      ["held", melt.id],
      ["available", null],
      ["held", null],
    ]);

    const hL3 = mkTok();
    await hL3.seed(mint, [H.proof(8, "sec-b1")], "spent");
    const rows3 = [
      legRow("known", tokB, "accepted"),
      legRow("fresh", tok(H.proof(256, "sec-g1")), "issued"),
    ];
    expect([
      (await hL3.call((t) => t.ingestLegacyRows(rows3))).ingestedRows,
      (await hL3.call((t) => t.ingestLegacyRows(rows3))).ingestedRows,
    ]).toEqual([1, 0]);

    const hRec = mkTok({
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
    expect([
      rep.reclaimedAmount,
      rep.reclaimedProofs.length,
      rep.spentProofs.length,
      rep.unresolvedProofs.length,
    ]).toEqual([20, 3, 1, 3]);
    expect([
      H.amountIn(await hRec.proofs(), "available"),
      (await hRec.opOf(closed.id))?.status,
      (await hRec.opOf(nfc.id))?.status,
    ]).toEqual([36, "returned", "returned"]);

    const hRace = mkTok({ receive: () => H.failMint(11001, "spent") });
    await hRace.seed(mint, psA, "handedOut");
    const raceIds = (await hRace.proofs()).map((p) => p.id);
    expect(
      (await hRace.call((t) => t.reclaim(raceIds))).unresolvedProofs,
    ).toHaveLength(2);
    const hOff = mkTok({
      checkProofsStates: (ps) =>
        ps.some((p) => p.secret === "offline")
          ? H.failNet()
          : H.answerProofStates()(ps),
    });
    await hOff.seed(mint, [H.proof(8, "offline")], "externalized");
    await hOff.seed("https://other-mint.example", psA, "handedOut");
    const offIds = (await hOff.proofs()).map((p) => p.id);
    expect([
      (await hOff.call((t) => t.reclaim(offIds))).reclaimedAmount,
      (await hOff.call((t) => t.reclaim(offIds))).reclaimedAmount,
      hOff.calls(),
    ]).toEqual([5, 0, 1]);
  });

  it("validates available/issued/transfer proofs and snapshots states without mutating", async () => {
    const [a1, a2, b1, z1, o1] = [
      H.proof(4, "sec-a1"),
      H.proof(2, "sec-a2"),
      H.proof(8, "sec-b1"),
      H.proof(3, "sec-z1"),
      H.proof(16, "sec-o1"),
    ];
    const mkVal = (st?: (s: string) => H.ProofStateName) => {
      const r = H.makeSvcRunner(
        Validation,
        Validation.layerWithoutDependencies,
        {
          wallets: {
            [mint]: H.fakeWallet({
              checkProofsStates: H.answerProofStates(st),
            }),
          },
        },
      );
      return {
        ...r,
        seedSend: async (
          status: D.OperationStatus,
          t: D.TokenText,
          ps: C.Proof[],
        ) => {
          const op = await r.seedOp(
            "send",
            status,
            mint,
            t,
            ps.reduce((s, e) => s + e.amount.toNumber(), 0),
          );
          await r.seed(mint, ps, "handedOut", op.id);
          return op;
        },
        opSt: async (id: D.OperationId) =>
          (await r.ops()).find((o) => o.id === id)?.status,
      };
    };
    const h = mkVal((s) => (s === "sec-z1" ? "SPENT" : "UNSPENT"));
    await h.seed(mint, [a1, a2, b1, z1]);
    await h.seed(other, [o1]);
    const res = await h.call((v) => v.checkAll);
    const ps = await h.proofs();
    expect([
      res.checkedProofs,
      res.markedSpent.map((e) => e.amount),
      res.unavailableMints,
    ]).toEqual([4, [3], [other]]);
    expect([
      H.stateOf(ps, "sec-z1"),
      H.stateOf(ps, "sec-o1"),
      H.proofsIn(ps, "available").length,
    ]).toEqual(["spent", "available", 4]);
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

    const hHeld = mkVal();
    await hHeld.seed(mint, [b1], "held", null);
    await hHeld.seed(mint, [a1], "held", D.OperationId.make("melt-1"));
    expect([
      (await hHeld.call((v) => v.checkAll)).checkedProofs,
      (await hHeld.proofs()).map((p) => p.state),
    ]).toEqual([0, ["held", "held"]]);

    const hPend = mkVal((s) => (s === "sec-a1" ? "PENDING" : "SPENT"));
    await hPend.seed(mint, [a1, a2]);
    expect([
      (await hPend.call((v) => v.checkAll)).markedSpent.map((e) => e.amount),
      H.stateOf(await hPend.proofs(), "sec-a1"),
    ]).toEqual([[2], "available"]);

    const h1 = mkVal(() => "SPENT");
    const op1 = await h1.seedSend("issued", tokA, [a1, a2]);
    expect([
      (await h1.call((v) => v.checkTransfer(op1.id))).status,
      (await h1.proofs()).map((p) => p.state),
      await h1.opSt(op1.id),
    ]).toEqual(["spent", ["spent", "spent"], "done"]);
    expect(h1.events).toContainEqual(
      expect.objectContaining({
        _tag: "OperationChanged",
        kind: "send",
        from: "issued",
        to: "done",
        reason: "claimed",
      }),
    );

    const h2 = mkVal((s) => (s === "sec-b1" ? "SPENT" : "UNSPENT"));
    const [sA, sB] = [
      await h2.seedSend("issued", tokA, [a1, a2]),
      await h2.seedSend("issued", tokB, [b1]),
    ];
    expect((await h2.call((v) => v.checkIssued)).claimed).toMatchObject([
      { operationId: sB.id, amount: 8 },
    ]);
    expect([
      await h2.opSt(sA.id),
      await h2.opSt(sB.id),
      H.stateOf(await h2.proofs(), "sec-a1"),
    ]).toEqual(["issued", "done", "handedOut"]);

    const h3 = mkVal((s) => (s === "sec-a1" ? "SPENT" : "UNSPENT"));
    const s3 = await h3.seedSend("issued", tokA, [a1, a2]);
    expect([
      (await h3.call((v) => v.checkIssued)).claimed,
      await h3.opSt(s3.id),
    ]).toEqual([[], "issued"]);
    const ps3 = await h3.proofs();
    expect([H.stateOf(ps3, "sec-a1"), H.stateOf(ps3, "sec-a2")]).toEqual([
      "spent",
      "handedOut",
    ]);

    const hSnap = mkVal((s) =>
      s === "sec-a2" ? "PENDING" : s === "sec-b1" ? "SPENT" : "UNSPENT",
    );
    await hSnap.seed(mint, [a1, a2]);
    await hSnap.seed(mint, [b1], "held", null);
    await hSnap.seed(mint, [z1], "spent");
    await hSnap.seed(other, [o1]);
    const snaps = await hSnap.call((v) => v.inspectProofStates);
    const snapPs = await hSnap.proofs();
    const idOf = (s: string) => snapPs.find((p) => p.secret === s)?.id;
    expect(snaps).toEqual([
      { proofId: idOf("sec-a1"), state: "unspent" },
      { proofId: idOf("sec-a2"), state: "pending" },
      { proofId: idOf("sec-b1"), state: "spent" },
      { proofId: idOf("sec-o1"), state: "unknown" },
    ]);
    expect(snapPs.map((p) => p.state)).toEqual([
      "available",
      "available",
      "held",
      "spent",
      "available",
    ]);
    expect(JSON.stringify(hSnap.events)).not.toContain("sec-a1");
  });
});
