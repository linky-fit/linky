import * as C from "@cashu/cashu-ts";
import { Effect, Exit } from "effect";
import { decodeTokenText, parseTokenText, Proof } from "./codec";
import * as D from "./domain";
import * as Core from "./internal/core";
import * as H from "./testing/harness";
import * as W from "./wallet";

const mint = H.TEST_MINT;
const other = D.MintUrl.make("https://other.example");
const cKey = H.counterKeyOf(mint);
const ksHex = D.KeysetId.make(H.KEYSET_HEX);
const otherKs = D.KeysetId.make("009a1f293253e41f");
const scope = { mint, unit: H.SAT, keysetId: ksHex };

describe("Send", () => {
  const src = [H.proof(4, "a1"), H.proof(2, "a2"), H.proof(8, "b1")];
  const feeKs = (ppk: number, denoms?: number[]) =>
    denoms
      ? Object.assign(new C.Keyset(H.KEYSET_HEX, "sat", true, ppk), {
          keys: Object.fromEntries(denoms.map((a) => [a, H.PUBKEY_HEX])),
        })
      : H.feeKeyset(ppk);
  const draft = (
    amount: number,
    produceAs: "issued" | "pending" = "issued",
    extra: { includeRecipientFee?: true; lockTo?: D.P2pkPubkey } = {},
  ) =>
    new W.SendDraft({
      mint,
      amount: D.Amount.make(amount),
      produceAs,
      ...extra,
    });
  const pSecs = (ps: ReadonlyArray<D.StoredProof>, st: D.ProofState) =>
    H.secretsOf(H.proofsIn(ps, st));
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
      restore: (start, count) => (
        restores.push({ start, count }),
        a.restore ? a.restore() : Promise.reject(new Error("no restore"))
      ),
    });
    const r = H.makeSvcRunner(W.Send, W.Send.layerWithoutDependencies, {
      wallets: { [mint]: wallet },
    });
    await r.seed(mint, a.proofs ?? src);
    return {
      ...r,
      calls,
      restores,
      outCfgs,
      send: (d: W.SendDraft) => r.call((s) => s.send(d)),
      sendErr: (d: W.SendDraft) => r.callErr((s) => s.send(d)),
    };
  };

  it("swaps, books, checks fees/NUT-11, reclaims lost swaps, recovers collisions, and ranks mints", async () => {
    const h = await mk({
      send: async () => ({
        keep: [H.proof(4, "a1"), H.proof(4, "k1")],
        send: [H.proof(4, "s1"), H.proof(1, "s2")],
      }),
    });
    await h.seed(other, [H.proof(16, "o1")]);
    const rec = await h.send(draft(5));
    const ps = await h.proofs();
    expect(rec).toMatchObject({
      mint,
      unit: "sat",
      amount: 5,
      changeAmount: 8,
      feePaid: 1,
    });
    expect([
      parseTokenText(rec.tokenText)?.amount,
      h.calls,
      await h.kvGet(cKey),
    ]).toEqual([
      5,
      [{ amount: 5, secrets: ["a1", "a2", "b1"], sendC: 1, keepC: 65 }],
      "66",
    ]);
    expect([
      pSecs(ps, "available"),
      pSecs(ps, "spent"),
      pSecs(ps, "handedOut"),
    ]).toEqual([
      ["a1", "k1", "o1"],
      ["a2", "b1"],
      ["s1", "s2"],
    ]);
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
    const r2 = await (
      await mk({
        send: async () => ({
          keep: [],
          send: [H.proof(4, "s1", v2), H.proof(2, "s2", v2)],
        }),
      })
    ).send(draft(6, "pending"));
    expect([
      decodeTokenText(r2.tokenText),
      decodeTokenText(r2.tokenText, [v2])?.proofs,
    ]).toEqual([null, r2.proofs]);

    const h1 = await mk({
      stateOf: (s) => (s === "b1" ? "SPENT" : "UNSPENT"),
      send: H.failNet,
    });
    expect((await h1.sendErr(draft(5)))._tag).toBe("MintUnreachable");
    const ps1 = await h1.proofs();
    expect([pSecs(ps1, "spent"), pSecs(ps1, "available")]).toEqual([
      ["b1"],
      ["a1", "a2"],
    ]);

    const hFee = await mk({ keysets: [feeKs(1000, [1])] });
    expect(await hFee.sendErr(draft(3))).toMatchObject({
      _tag: "AmountConsumedByFee",
      amount: 3,
      fee: 3,
    });
    expect(hFee.calls).toEqual([]);
    const hLow = await mk({ keysets: [feeKs(1000)] });
    expect(
      await hLow.sendErr(draft(14, "pending", { includeRecipientFee: true })),
    ).toMatchObject({
      _tag: "InsufficientFunds",
      available: 14,
    });
    expect(hLow.calls).toEqual([]);
    const h3 = await mk({
      keysets: [feeKs(100)],
      send: () => Promise.reject(new Error("down")),
    });
    expect(
      (await h3.sendErr(draft(1, "pending", { includeRecipientFee: true })))
        ._tag,
    ).toBe("MintRejected");
    expect(h3.calls).toMatchObject([{ amount: 1, includeFees: true }]);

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
    expect([
      (await hLost.sendErr(draft(4)))._tag,
      (await hLost.send(draft(4))).amount,
      hLost.restores,
    ]).toEqual(["MintUnreachable", 4, [{ start: 1, count: 1 }]]);
    const psL = await hLost.proofs();
    expect([pSecs(psL, "spent"), pSecs(psL, "handedOut")]).toEqual([
      ["a1", "lost"],
      ["s1"],
    ]);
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
      const hc = await mk({
        send: (c) =>
          c.sendC < 40
            ? Promise.reject(col)
            : Promise.resolve({
                keep: [H.proof(9, "k1")],
                send: [H.proof(4, "s1")],
              }),
        restore: async () => ({ proofs: [], lastCounterWithSignature: 39 }),
      });
      await hc.send(draft(4));
      expect([hc.calls.map((c) => c.sendC), await hc.kvGet(cKey)]).toEqual([
        [1, 40],
        "105",
      ]);
    }
    const hBound = await mk({
      send: () => H.failMint(11008, "Duplicate outputs"),
      restore: async () => ({ proofs: [] }),
    });
    expect(await hBound.sendErr(draft(4))).toMatchObject({
      _tag: "MintRejected",
      code: 11008,
    });
    expect([
      hBound.calls.map((c) => c.sendC),
      (await hBound.proofs()).every((p) => p.state === "available"),
    ]).toEqual([[1, 129, 257, 385, 513], true]);

    const lockTo = D.P2pkPubkey.make(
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
    expect([(await hOk.send(ld)).lockTo, await hOk.kvGet(cKey)]).toEqual([
      lockTo,
      "2",
    ]);
    expect(hOk.outCfgs).toEqual([
      {
        send: { type: "p2pk", options: { pubkey: lockTo } },
        keep: { type: "deterministic", counter: 1 },
      },
    ]);
    const hNo = await mk({ nut11: false });
    expect([
      (await hNo.sendErr(ld))._tag,
      hNo.outCfgs,
      (await hNo.proofs()).every((p) => p.state === "available"),
    ]).toEqual(["LockingUnsupported", [], true]);

    const [main, big, small] = [
      "https://main.mint",
      "https://big.foreign",
      "https://small.foreign",
    ].map((u) => D.MintUrl.make(u));
    const balances = [
      { amount: 50, mint: main },
      { amount: 200, mint: big },
      { amount: 80, mint: small },
    ];
    expect(
      W.rankSendMints({
        balances,
        amount: 40,
        isPreferredMint: (m) => m === main,
      }),
    ).toEqual([big, small, main]);
    expect(
      [500, 0, Number.NaN].map((amount) =>
        W.planSendMint({ balances, amount }),
      ),
    ).toEqual([null, null, null]);
    expect(
      W.planSendMint({
        balances: [
          { amount: 100, mint: D.MintUrl.make("https://Mint.Example.com") },
          { amount: 80, mint: D.MintUrl.make("https://mint.example.com") },
          { amount: 50, mint: D.MintUrl.make("https://foreign.example") },
        ],
        amount: 40,
        isPreferredMint: (m) => m.toLowerCase() === "https://mint.example.com",
      }),
    ).toBe("https://foreign.example");
  });
});

describe("Mints & FeeProbe", () => {
  const mkM = (wallets: Record<string, Core.LoadedWallet> = {}) => {
    const r = H.makeSvcRunner(W.Mints, W.Mints.layerWithoutDependencies, {
      wallets,
    });
    return {
      ...r,
      insOp: (
        kind: D.OperationKind,
        m: D.MintUrl,
        status: D.OperationStatus = "done",
        sourceMint: D.MintUrl | null = null,
        tok: string | null = null,
      ) =>
        Effect.runPromise(
          r.storage.operations.insert(
            Core.makeNewOperation({
              kind,
              status,
              mint: m,
              unit: H.SAT,
              amount: D.Amount.make(1),
              createdAt: D.UnixSeconds.make(1_700_000_000),
              sourceMint,
              tokenText: tok ? D.TokenText.make(tok) : null,
            }),
          ),
        ),
    };
  };

  it("overrides known icons, builds MintInfo, manages knownMints, rejects keyset impostors, verifies loadWallet, and probes fees", async () => {
    expect([
      W.getMintIconOverride("CASHU.CZ"),
      W.getMintIconOverride("constructor"),
    ]).toEqual(["https://cashu.cz/icon.webp", null]);
    const w = H.fakeWallet({
      keysetId: "01aaaa",
      keyChain: H.fakeKeyChain([
        new C.Keyset("01aaaa", "sat", true, 120),
        new C.Keyset("01bbbb", "sat", true, 5),
      ]),
      getMintInfo: () =>
        new C.MintInfo({
          ...H.fakeMintInfo(true, {
            "15": { methods: [{ method: "bolt11", unit: "sat" }] },
          }).cache,
          name: "Test mint",
          icon_url: "https://mint.example/icon.png",
        }),
    });
    const h = mkM({ [mint]: w });
    const info = await h.call((m) => m.info(mint));
    expect(info).toEqual(
      new W.MintInfo({
        url: mint,
        name: "Test mint",
        inputFeePpk: 120,
        supportsMpp: true,
        supportsP2pk: false,
        isFakeLightning: false,
        iconUrl: "https://mint.example/icon.png",
      }),
    );
    expect(h.events).toMatchObject([
      {
        _tag: "OperationSucceeded",
        name: "mints.info",
        params: { mint },
        result: info,
      },
    ]);

    const [seen, target, source] = [
      "https://seen.example",
      "https://target.example",
      "https://source.example",
    ].map((u) => D.MintUrl.make(u));
    const hk = mkM();
    await hk.seed(mint, [H.proof(1, "p-1")]);
    await hk.seed("https://spent.example", [H.proof(1, "p-2")], "spent");
    await hk.insOp("autoswap", target, "done", source);
    await hk.kvSet(Core.seenMintKey(seen), seen);
    await hk.kvSet(
      "linkshu.seenMints." + encodeURIComponent("https://mint.example/"),
      "https://mint.example/",
    );
    await hk.kvSet("linkshu.seenMints.garbage", "not-a-url");
    expect(await hk.call((m) => m.knownMints)).toEqual([
      mint,
      seen,
      source,
      target,
    ]);

    const h1 = mkM();
    await h1.kvSet(Core.seenMintKey(mint), mint);
    await h1.seed(other, [H.proof(1, "p-1")]);
    await h1.call((m) => m.removeKnownMint(mint));
    expect([
      await h1.call((m) => m.knownMints),
      await h1.kvGet(Core.seenMintKey(mint)),
    ]).toEqual([[other], null]);

    const h2 = mkM();
    await h2.kvSet(Core.seenMintKey(mint), mint);
    await h2.seed(mint, [H.proof(1, "p-1")]);
    const err = new D.MintInUse({
      mint,
      proofCount: 1,
      deferredReceiveCount: 0,
    });
    expect([
      await h2.callErr((m) => m.removeKnownMint(mint)),
      await h2.kvGet(Core.seenMintKey(mint)),
    ]).toEqual([err, mint]);
    expect(h2.events).toMatchObject([
      { _tag: "OperationFailed", name: "mints.removeKnownMint", error: err },
    ]);

    const h3 = mkM();
    await h3.kvSet(Core.seenMintKey(mint), mint);
    for (const [k, st, tok] of [
      ["deferredReceive", "pending", "cashuA1"],
      ["deferredReceive", "done", "cashuA2"],
      ["deferredReceive", "failed", "cashuA3"],
      ["receive", "done", "cashuA4"],
    ] as const)
      await h3.insOp(k, mint, st, null, tok);
    expect(await h3.callErr((m) => m.removeKnownMint(mint))).toEqual(
      new D.MintInUse({ mint, proofCount: 0, deferredReceiveCount: 1 }),
    );

    const [honest, impostor, ks] = [
      D.MintUrl.make("https://honest.example"),
      D.MintUrl.make("https://impostor.example"),
      "00ad268c4d1f5826",
    ];
    const heldAt = (holder: D.MintUrl, at: number) =>
      new D.StoredProof({
        id: D.ProofId.make(`${holder}-${at}`),
        mint: holder,
        unit: H.SAT,
        keysetId: D.KeysetId.make(ks),
        amount: D.Amount.make(1),
        secret: `secret-${holder}-${at}`,
        C: H.PUBKEY_HEX,
        dleq: null,
        state: "available",
        operationId: null,
        createdAt: D.UnixSeconds.make(at),
      });
    const rej = Exit.fail(
      expect.objectContaining({
        _tag: "MintRejected",
        mint: impostor,
        detail: `its keyset belongs to ${honest}`,
      }),
    );
    const mkInst = (rows: D.StoredProof[], active = true) => {
      const kv = D.makeInMemoryKeyValueStore();
      const asked: Array<ReadonlyArray<string>> = [];
      const wl = H.fakeWallet({
        keysetId: ks,
        keyChain: H.fakeKeyChain([new C.Keyset(ks, "sat", active)]),
      });
      return {
        kv,
        asked,
        inst: Core.makeWalletInstances(
          kv,
          async () => wl,
          (ids) => (asked.push(ids), Effect.sync(() => rows)),
        ),
      };
    };
    const a = mkInst([heldAt(honest, 1)]);
    expect([
      await Effect.runPromiseExit(a.inst.get(impostor, H.SAT)),
      await Effect.runPromise(a.kv.get(Core.seenMintKey(impostor))),
      a.asked,
    ]).toEqual([rej, null, [[ks]]]);
    expect(
      await Effect.runPromiseExit(
        mkInst([heldAt(honest, 1)], false).inst.get(impostor, H.SAT),
      ),
    ).toEqual(rej);
    const c = mkInst([heldAt(impostor, 2), heldAt(honest, 1)]);
    expect([
      Exit.isSuccess(await Effect.runPromiseExit(c.inst.get(honest, H.SAT))),
      await Effect.runPromiseExit(c.inst.get(impostor, H.SAT)),
    ]).toEqual([true, rej]);
    const synced: D.StoredProof[] = [];
    const d = mkInst(synced);
    await Effect.runPromise(d.inst.get(impostor, H.SAT));
    synced.push(heldAt(honest, 1));
    expect(await Effect.runPromiseExit(d.inst.get(impostor, H.SAT))).toEqual(
      rej,
    );

    const keys = {
      "1": "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
    };
    const otherKeys = {
      "1": "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5",
    };
    const infoRes: C.GetInfoResponse = {
      name: "Test mint",
      pubkey: keys["1"],
      version: "test",
      contact: [],
      nuts: {
        "4": { methods: [], disabled: false },
        "5": { methods: [], disabled: false },
      },
    };
    const mkKs = (v: number): C.MintKeyset => ({
      id: C.deriveKeysetId(keys, { versionByte: v }),
      active: true,
      unit: "sat",
      input_fee_ppk: 0,
    });
    const serve = (meta: C.MintKeyset[], served: C.MintKeys[]) => {
      vi.spyOn(C.Mint.prototype, "getInfo").mockResolvedValue(infoRes);
      vi.spyOn(C.Mint.prototype, "getKeySets").mockResolvedValue({
        keysets: meta,
      });
      return vi
        .spyOn(C.Mint.prototype, "getKeys")
        .mockResolvedValue({ keysets: served });
    };
    const load = () =>
      Core.loadWallet({
        Mint: C.Mint,
        Wallet: C.Wallet,
        mintUrl: mint,
        unit: " sat ",
      });
    try {
      const meta = mkKs(1);
      serve([meta], [{ ...meta, keys: otherKeys }]);
      const cacheSpy = vi.spyOn(C.Wallet.prototype, "loadMintFromCache");
      const w1 = await load();
      expect(() => w1.getKeyset()).toThrow();
      await expect(w1.keyChain.ensureKeysetKeys(meta.id)).rejects.toThrow(
        "Keyset verification failed",
      );
      expect(w1.keyChain.getKeyset(meta.id).hasKeys).toBe(false);
      expect(cacheSpy).not.toHaveBeenCalled();
      const [active, inactive] = [mkKs(1), { ...mkKs(0), active: false }];
      const getKeys = serve([active, inactive], [{ ...active, keys }]);
      const w2 = await load();
      getKeys.mockResolvedValue({
        keysets: [{ ...inactive, keys: otherKeys }],
      });
      await expect(w2.keyChain.ensureKeysetKeys(inactive.id)).rejects.toThrow(
        "Keyset verification failed",
      );
      getKeys.mockResolvedValue({ keysets: [{ ...inactive, keys }] });
      const restored = await w2.keyChain.ensureKeysetKeys(inactive.id);
      expect([restored.keys, restored.verify()]).toEqual([keys, true]);
      vi.restoreAllMocks();
      const infoJson = JSON.stringify({
        ...infoRes,
        nuts: {
          ...infoRes.nuts,
          "4": {
            methods: [{ method: "bolt11", unit: "sat", max_amount: "__MAX__" }],
            disabled: false,
          },
        },
      }).replace('"__MAX__"', "9007199254740993");
      const resp: Record<string, string> = {
        "/v1/info": infoJson,
        "/v1/keysets": JSON.stringify({ keysets: [meta] }),
        "/v1/keys": JSON.stringify({ keysets: [{ ...meta, keys }] }),
      };
      vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0]) => {
        const body =
          resp[
            new URL(input instanceof Request ? input.url : String(input))
              .pathname
          ];
        return new Response(body ?? "null", {
          status: body ? 200 : 404,
          headers: { "content-type": "application/json" },
        });
      });
      expect(
        (await load()).getMintInfo().cache.nuts["4"]?.methods[0]?.max_amount,
      ).toBe(9007199254740993n);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }

    const probeMint = D.MintUrl.make("https://probe.example");
    const calls: string[] = [];
    const hp = H.makeSvcRunner(
      W.FeeProbe,
      W.FeeProbe.layerWithoutDependencies,
      {
        get: (url) =>
          Effect.succeed(
            H.fakeWallet({
              createMintQuoteBolt11: async () => (
                calls.push(`mintQuote:${url}`),
                H.mintQuoteRes({
                  quote: "mint-quote-1",
                  request: "lnbc100u1pexampleinvoice",
                  amount: C.Amount.from(10_000),
                  expiry: null,
                })
              ),
              createMeltQuoteBolt11: async () => (
                calls.push(`meltQuote:${url}`),
                H.meltQuoteRes({
                  quote: "melt-quote-1",
                  request: "lnbc100u1pexampleinvoice",
                  amount: C.Amount.from(10_000),
                  fee_reserve: C.Amount.from(101),
                  expiry: 0,
                })
              ),
            }),
          ),
      },
    );
    const fp = await hp.call((s) =>
      s.probeLightningFee(new W.FeeProbeDraft({ mint, probeMint })),
    );
    expect([fp.amount, fp.feeReserve, calls]).toEqual([
      10_000,
      101,
      [`mintQuote:${probeMint}`, `meltQuote:${mint}`],
    ]);
    expect(fp.percent).toBeCloseTo(1.01);
  });
});

describe("Restore", () => {
  const curKey = Core.restoreCursorKey(scope);
  const mkR = (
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
            ? {
                lastCounterWithSignature: Math.max(...found.map((e) => e.slot)),
              }
            : {}),
        };
      },
    });
    const r = H.makeSvcRunner(W.Restore, W.Restore.layerWithoutDependencies, {
      wallets: { [mint]: wallet },
    });
    return {
      ...r,
      calls,
      restore: (
        mints: ReadonlyArray<D.MintUrl> = [mint],
        onP?: (u: W.RestoreProgress) => void,
      ) => r.call((s) => s.restore(new W.RestoreDraft({ mints }), onP)),
      reclaim: (
        mints: ReadonlyArray<D.MintUrl> = [mint],
        onP?: (u: W.RestoreProgress) => void,
      ) =>
        r.call((s) => s.restoreAndReclaim(new W.RestoreDraft({ mints }), onP)),
    };
  };

  it("restores, reclaims newly discovered proofs, wipes seed state, and scans keysets", async () => {
    const p = H.proof;
    const offline = D.MintUrl.make("https://offline.example");
    const prog: W.RestoreProgress[] = [];
    const r1 = await mkR().restore([offline, mint, mint], (u) => prog.push(u));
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

    const h2 = mkR({
      signed: [
        { slot: 1, proof: p(4, "spent") },
        { slot: 3, proof: p(4, "r1") },
        { slot: 4, proof: p(16, "pending") },
        { slot: 5, proof: p(8, "r2") },
      ],
      stateOf: (s) =>
        s === "spent" ? "SPENT" : s === "pending" ? "PENDING" : "UNSPENT",
    });
    await h2.kvSet(Core.seenMintKey(mint), mint);
    expect(await h2.restore()).toMatchObject({
      restoredAmount: 12,
      restoredProofs: 2,
      scannedMints: [mint],
      unavailableMints: [],
    });
    const ps2 = await h2.proofs();
    expect([
      H.secretsOf(ps2),
      H.amountIn(ps2, "available"),
      await h2.kvGet(curKey),
      await h2.kvGet(cKey),
      h2.calls,
    ]).toEqual([["r1", "r2"], 12, "6", "6", [{ start: 0, keysetId: ksHex }]]);
    await h2.call((s) => s.wipeSeedBoundState);
    expect([
      await h2.kvGet(cKey),
      await h2.kvGet(curKey),
      await h2.kvGet(Core.seenMintKey(mint)),
      await h2.kvGet(Core.seenKeysetKey(mint, H.SAT, ksHex)),
      (await h2.proofs()).length,
    ]).toEqual([null, null, mint, ksHex, 2]);

    const h3 = mkR({
      keysets: [
        new C.Keyset(ksHex, "sat", true, 0),
        new C.Keyset(otherKs, "sat", false, 0),
        new C.Keyset("00ffffffffffffff", "usd", true, 0),
      ],
    });
    await h3.restore();
    expect([
      h3.calls.map((c) => c.keysetId),
      await h3.kvGet(Core.seenKeysetKey(mint, H.SAT, otherKs)),
    ]).toEqual([[ksHex, otherKs], otherKs]);

    const received: string[] = [];
    const prog2: W.RestoreProgress[] = [];
    const states: ReadonlyArray<D.ProofState> = [
      "available",
      "held",
      "handedOut",
      "externalized",
      "spent",
    ];
    const h = mkR({
      signed: [
        ...states.map((s, slot) => ({ slot, proof: p(8, `known-${s}`) })),
        { slot: 5, proof: p(4, "newly-found") },
      ],
      receive: async (text) => (
        expect(prog2.at(-1)?.phase).toBe("refreshing"),
        received.push(text),
        [p(2, "fresh-two"), p(1, "fresh-one")]
      ),
    });
    for (const s of states) await h.seed(mint, [p(8, `known-${s}`)], s);
    const [first, second] = [
      await h.reclaim([mint], (u) => prog2.push(u)),
      await h.reclaim(),
    ];
    expect([
      received.length,
      C.getDecodedToken(received[0], [ksHex]).proofs.map((x) => x.secret),
      first.restore.restoredAmount,
      first.reclaim.reclaimedAmount,
      second.restore.restoredProofs,
    ]).toEqual([1, ["newly-found"], 4, 3, 0]);
    const ps = await h.proofs();
    for (const s of states) expect(H.stateOf(ps, `known-${s}`)).toBe(s);
    expect([H.stateOf(ps, "newly-found"), H.stateOf(ps, "fresh-two")]).toEqual([
      "spent",
      "available",
    ]);
    expect(JSON.stringify(h.events)).not.toContain("newly-found");

    const hFail = mkR({
      signed: [{ slot: 1, proof: p(4, "found") }],
      receive: () => Promise.reject(new Error("down")),
    });
    const fr = await hFail.reclaim();
    const fps = await hFail.proofs();
    expect([
      fr.reclaim.reclaimedAmount,
      fr.reclaim.unresolvedProofs,
      fps[0]?.state,
    ]).toEqual([0, fps.map((x) => x.id), "available"]);

    expect(curKey).toBe(
      `linkshu.restoreCursor.https%3A%2F%2Fmint.example.sat.${H.KEYSET_HEX}`,
    );
    expect(Core.restoreCursorKey({ ...scope, keysetId: otherKs })).not.toBe(
      curKey,
    );
    const kv = D.makeInMemoryKeyValueStore();
    expect([
      await Effect.runPromise(Core.advanceRestoreCursor(kv, scope, 4200)),
      await Effect.runPromise(Core.advanceRestoreCursor(kv, scope, 300)),
      await Effect.runPromise(kv.get(curKey)),
    ]).toEqual([4200, 4200, "4200"]);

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
      ) => Effect.Effect<Core.RestoreBatch, D.MintUnreachable>,
      stFn?: (
        ps: ReadonlyArray<Proof>,
      ) => Effect.Effect<
        ReadonlyArray<Core.ProofStateEntry>,
        D.MintUnreachable
      >,
      known: ReadonlyArray<string> = [],
    ) => {
      const [starts, checked]: [number[], Array<ReadonlyArray<string>>] = [
        [],
        [],
      ];
      const res = await Effect.runPromise(
        Core.scanKeyset({
          restoreFrom: (st) => (starts.push(st), restore(st)),
          proofStates: (xs) => {
            checked.push(xs.map((x) => x.secret));
            return (
              stFn ??
              ((cs) => Effect.succeed(cs.map(() => ({ state: "UNSPENT" }))))
            )(xs);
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
      (xs) =>
        Effect.succeed(
          xs.map((x) => ({
            state: x.secret === "spent" ? "SPENT" : "UNSPENT",
          })),
        ),
      ["known"],
    );
    expect([s1.starts, s1.checked, s1.res]).toEqual([
      [1000],
      [["fresh", "spent"]],
      { status: "ok", nextCursor: 4501, proofs: [dp("fresh")] },
    ]);
    const s2 = await scan(4200, 4200, (st) =>
      Effect.succeed(
        st === 0
          ? { proofs: [dp("deep")], lastCounterWithSignature: 4700 }
          : { proofs: [], lastCounterWithSignature: null },
      ),
    );
    expect([s2.starts, s2.res]).toEqual([
      [200, 0],
      { status: "ok", nextCursor: 4701, proofs: [dp("deep")] },
    ]);
    const s3 = await scan(0, 1, () => down);
    expect([s3.res, s3.checked]).toEqual([{ status: "unavailable" }, []]);
    const s4 = await scan(9000, 0, (st) =>
      st === 0
        ? down
        : Effect.succeed({ proofs: [], lastCounterWithSignature: 4900 }),
    );
    expect([s4.starts, s4.res]).toEqual([
      [5000, 0],
      { status: "ok", nextCursor: 4901, proofs: [] },
    ]);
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
