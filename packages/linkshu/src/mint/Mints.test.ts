import * as C from "@cashu/cashu-ts";
import { Effect, Exit } from "effect";
import * as D from "../domain";
import { makeNewOperation } from "../internal/core";
import * as P from "../ports";
import * as H from "../testing/harness";
import * as M from "./Mints";

const mint = D.MintUrl.make("https://mint.example");
const other = D.MintUrl.make("https://other.example");
const sat = D.CurrencyUnit.make("sat");
const mk = (wallets: Record<string, M.LoadedWallet> = {}) => {
  const r = H.makeSvcRunner(M.Mints, M.Mints.layerWithoutDependencies, {
    wallets,
  });
  const insOp = (
    kind: P.OperationKind,
    m: D.MintUrl,
    status: P.OperationStatus = "done",
    sourceMint: D.MintUrl | null = null,
    tok: string | null = null,
  ) =>
    Effect.runPromise(
      r.storage.operations.insert(
        makeNewOperation({
          kind,
          status,
          mint: m,
          unit: sat,
          amount: D.Amount.make(1),
          createdAt: D.UnixSeconds.make(1_700_000_000),
          sourceMint,
          tokenText: tok ? D.TokenText.make(tok) : null,
        }),
      ),
    );
  return { ...r, insOp };
};

it("only overrides known mint hosts", () => {
  expect(M.getMintIconOverride("CASHU.CZ")).toBe("https://cashu.cz/icon.webp");
  expect(M.getMintIconOverride("constructor")).toBeNull();
});

describe("Mints", () => {
  it("builds MintInfo, collects knownMints, and guards removeKnownMint", async () => {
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
    const h = mk({ [mint]: w });
    const info = await h.call((m) => m.info(mint));
    expect(info).toEqual(
      new M.MintInfo({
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
    const hk = mk();
    await hk.seed(mint, [H.proof(1, "p-1")]);
    await hk.seed("https://spent.example", [H.proof(1, "p-2")], "spent");
    await hk.insOp("autoswap", target, "done", source);
    await hk.kvSet(M.seenMintKey(seen), seen);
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
    const h1 = mk();
    await h1.kvSet(M.seenMintKey(mint), mint);
    await h1.seed(other, [H.proof(1, "p-1")]);
    await h1.call((m) => m.removeKnownMint(mint));
    expect(await h1.call((m) => m.knownMints)).toEqual([other]);
    expect(await h1.kvGet(M.seenMintKey(mint))).toBeNull();
    const h2 = mk();
    await h2.kvSet(M.seenMintKey(mint), mint);
    await h2.seed(mint, [H.proof(1, "p-1")]);
    const err = new D.MintInUse({
      mint,
      proofCount: 1,
      deferredReceiveCount: 0,
    });
    expect(await h2.callErr((m) => m.removeKnownMint(mint))).toEqual(err);
    expect(await h2.kvGet(M.seenMintKey(mint))).toBe(mint);
    expect(h2.events).toMatchObject([
      { _tag: "OperationFailed", name: "mints.removeKnownMint", error: err },
    ]);
    const h3 = mk();
    await h3.kvSet(M.seenMintKey(mint), mint);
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
  });
  it("rejects keyset impostors (active, inactive, tie-broken by oldest proof, or after sync)", async () => {
    const honest = D.MintUrl.make("https://honest.example");
    const impostor = D.MintUrl.make("https://impostor.example");
    const ks = "00ad268c4d1f5826";
    const heldAt = (holder: D.MintUrl, at: number) =>
      new P.StoredProof({
        id: D.ProofId.make(`${holder}-${at}`),
        mint: holder,
        unit: sat,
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
    const mkInst = (rows: P.StoredProof[], active = true) => {
      const kv = P.makeInMemoryKeyValueStore();
      const asked: Array<ReadonlyArray<string>> = [];
      const w = H.fakeWallet({
        keysetId: ks,
        keyChain: H.fakeKeyChain([new C.Keyset(ks, "sat", active)]),
      });
      return {
        kv,
        asked,
        inst: M.makeWalletInstances(
          kv,
          async () => w,
          (ids) => (asked.push(ids), Effect.sync(() => rows)),
        ),
      };
    };
    const a = mkInst([heldAt(honest, 1)]);
    expect(await Effect.runPromiseExit(a.inst.get(impostor, sat))).toEqual(rej);
    expect(
      await Effect.runPromise(a.kv.get(M.seenMintKey(impostor))),
    ).toBeNull();
    expect(a.asked).toEqual([[ks]]);
    const b = mkInst([heldAt(honest, 1)], false);
    expect(await Effect.runPromiseExit(b.inst.get(impostor, sat))).toEqual(rej);
    const c = mkInst([heldAt(impostor, 2), heldAt(honest, 1)]);
    expect(
      Exit.isSuccess(await Effect.runPromiseExit(c.inst.get(honest, sat))),
    ).toBe(true);
    expect(await Effect.runPromiseExit(c.inst.get(impostor, sat))).toEqual(rej);
    const synced: P.StoredProof[] = [];
    const d = mkInst(synced);
    await Effect.runPromise(d.inst.get(impostor, sat));
    synced.push(heldAt(honest, 1));
    expect(await Effect.runPromiseExit(d.inst.get(impostor, sat))).toEqual(rej);
  });
  it("loadWallet verifies active & inactive keysets without cache fallback and preserves JSONInt", async () => {
    const keys = {
      "1": "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
    };
    const otherKeys = {
      "1": "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5",
    };
    const info: C.GetInfoResponse = {
      name: "Test mint",
      pubkey: keys["1"],
      version: "test",
      contact: [],
      nuts: {
        "4": { methods: [], disabled: false },
        "5": { methods: [], disabled: false },
      },
    };
    const ks = (v: number): C.MintKeyset => ({
      id: C.deriveKeysetId(keys, { versionByte: v }),
      active: true,
      unit: "sat",
      input_fee_ppk: 0,
    });
    const serve = (meta: C.MintKeyset[], served: C.MintKeys[]) => {
      vi.spyOn(C.Mint.prototype, "getInfo").mockResolvedValue(info);
      vi.spyOn(C.Mint.prototype, "getKeySets").mockResolvedValue({
        keysets: meta,
      });
      return vi
        .spyOn(C.Mint.prototype, "getKeys")
        .mockResolvedValue({ keysets: served });
    };
    const load = () =>
      M.loadWallet({
        Mint: C.Mint,
        Wallet: C.Wallet,
        mintUrl: mint,
        unit: " sat ",
      });
    try {
      const meta = ks(1);
      serve([meta], [{ ...meta, keys: otherKeys }]);
      const cacheSpy = vi.spyOn(C.Wallet.prototype, "loadMintFromCache");
      const w1 = await load();
      expect(() => w1.getKeyset()).toThrow();
      await expect(w1.keyChain.ensureKeysetKeys(meta.id)).rejects.toThrow(
        "Keyset verification failed",
      );
      expect(w1.keyChain.getKeyset(meta.id).hasKeys).toBe(false);
      expect(cacheSpy).not.toHaveBeenCalled();
      const [active, inactive] = [ks(1), { ...ks(0), active: false }];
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
        ...info,
        nuts: {
          ...info.nuts,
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
  });
});
