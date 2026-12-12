import { getDecodedToken } from "@cashu/cashu-ts";
import { Effect, type Scope } from "effect";
import { createECDH } from "node:crypto";
import * as S from "../../src";
import { makeNewOperation } from "../../src/internal/core";
import { allProofs } from "../../src/testing/harness";
import * as T from "./helpers";

const keypair = () => {
  const ecdh = createECDH("secp256k1");
  ecdh.generateKeys();
  return {
    privkey: S.QuoteLockingKey.make(
      ecdh.getPrivateKey("hex").padStart(64, "0"),
    ),
    pubkey: ecdh.getPublicKey("hex", "compressed"),
  };
};
const runS = <A, E>(
  cfg: Parameters<typeof S.runLinkshu>[0],
  p: Effect.Effect<A, E, S.LinkshuServices | Scope.Scope>,
) => S.runLinkshu(cfg, Effect.scoped(p));
const rcv = (text: string) =>
  Effect.flatMap(S.Receive, (r) => r.receive(new S.ReceiveDraft({ text })));
const snd = (amount: number) =>
  Effect.flatMap(S.Send, (s) =>
    s.send(
      new S.SendDraft({
        mint: T.mintUrl,
        amount: S.Amount.make(amount),
        produceAs: "issued",
      }),
    ),
  );

describe("lightning flows against the local mints", () => {
  it("locks topup quotes with NUT-20, resumes interrupted topups, and adopts locked quotes", async () => {
    const st1 = T.durableStorage();
    const { privkey, pubkey } = keypair();
    const { quote, receipt } = await runS(
      { bip39Seed: T.randomSeed(), ...st1.layers },
      Effect.gen(function* () {
        const h = yield* (yield* S.Topup).start(
          new S.TopupDraft({ mint: T.mintUrl, amount: S.Amount.make(48) }),
          {
            lockingKey: privkey,
          },
        );
        return { quote: h.quote, receipt: yield* h.result };
      }),
    );
    expect(quote.locked).toBe(true);
    expect(receipt.amount).toBe(48);
    expect(T.availableTotalOf(await Effect.runPromise(st1.proofs.all))).toBe(
      48,
    );
    const chk = await (
      await T.loadMintWallet()
    ).checkMintQuoteBolt11(quote.quoteId);
    expect(chk).toMatchObject({ pubkey, state: "ISSUED" });
    const seed = T.randomSeed();
    const st2 = T.durableStorage();
    const pendingQ = await runS(
      { bip39Seed: seed, ...st2.layers },
      Effect.map(
        Effect.flatMap(S.Topup, (t) =>
          t.start(
            new S.TopupDraft({ mint: T.mintUrl, amount: S.Amount.make(64) }),
          ),
        ),
        (h) => h.quote,
      ),
    );
    expect(await T.pendingOperations(st2.operations, "topup")).toHaveLength(1);
    const res = await runS(
      { bip39Seed: seed, ...st2.layers },
      Effect.gen(function* () {
        const [first] = yield* (yield* S.Topup).resumePending();
        assert(first !== undefined);
        return { rec: yield* first.result, sent: yield* snd(8) };
      }),
    );
    expect(res.rec).toMatchObject({ quoteId: pendingQ.quoteId, amount: 64 });
    expect(T.availableTotalOf(await Effect.runPromise(st2.proofs.all))).toBe(
      64 - 8 - res.sent.feePaid,
    );
    const st3 = T.durableStorage();
    const kp = keypair();
    const extQ = await (
      await T.loadMintWallet()
    ).createLockedMintQuote(40, kp.pubkey);
    const paidDraft = new S.PaidQuoteDraft({
      quoteId: S.QuoteId.make(extQ.quote),
      mint: T.mintUrl,
      amount: S.Amount.make(40),
      invoice: S.Bolt11Invoice.make(extQ.request),
      expiresAt: extQ.expiry ? S.UnixSeconds.make(extQ.expiry) : null,
      locked: true,
    });
    const cfg3 = { bip39Seed: T.randomSeed(), ...st3.layers };
    const noKey = await S.runLinkshu(
      cfg3,
      Effect.flatMap(S.Topup, (t) => Effect.result(t.adopt(paidDraft))),
    );
    assert(noKey._tag === "Failure");
    expect(noKey.failure._tag).toBe("MintRejected");
    const withKey = await S.runLinkshu(
      cfg3,
      Effect.flatMap(S.Topup, (t) =>
        t.adopt(paidDraft, { lockingKey: kp.privkey }),
      ),
    );
    expect(withKey.amount).toBe(40);
    expect(T.availableTotalOf(await Effect.runPromise(st3.proofs.all))).toBe(
      40,
    );
  });
  it("melts a bolt11 invoice and reproduces state via seed restore", async () => {
    const seed = T.randomSeed();
    const funded = await T.fundToken(64);
    const draft = new S.MeltDraft({
      mint: T.mintUrl,
      invoice: await T.invoiceFor(21),
    });
    const paid = await S.runLinkshu(
      { bip39Seed: seed },
      Effect.gen(function* () {
        yield* rcv(funded);
        const m = yield* S.Melt;
        return {
          quoted: yield* m.quote(draft),
          receipt: yield* m.melt(draft),
          proofs: yield* allProofs,
          ops: yield* (yield* S.Tokens).operations,
        };
      }),
    );
    expect(paid.receipt).toMatchObject({
      paidAmount: 21,
      feeReserve: paid.quoted.feeReserve,
    });
    expect(paid.proofs.some((p) => p.state === "held")).toBe(false);
    expect(paid.ops.find((o) => o.kind === "melt")).toMatchObject({
      status: "paid",
      quoteId: paid.receipt.quoteId,
    });
    const avail = T.availableTotalOf(paid.proofs);
    const restored = await S.runLinkshu(
      { bip39Seed: seed },
      Effect.gen(function* () {
        return {
          report: yield* (yield* S.Restore).restore(
            new S.RestoreDraft({ mints: [T.mintUrl] }),
          ),
          sent: yield* snd(2),
        };
      }),
    );
    expect(restored.report.restoredAmount).toBe(avail);
    expect(restored.sent.amount).toBe(2);
  });
  it("autoswaps between mints and resumes an interrupted claim once", async () => {
    expect(T.targetMintUrl).not.toBe(T.mintUrl);
    const { proofs, operations, layers } = T.durableStorage();
    const funded = await T.fundToken(256);
    const { receipt, funding } = await S.runLinkshu(
      { bip39Seed: T.randomSeed(), ...layers },
      Effect.gen(function* () {
        const f = yield* rcv(funded);
        const r = yield* (yield* S.Autoswap).claim(
          new S.AutoswapDraft({
            sourceMint: T.mintUrl,
            targetMint: T.targetMintUrl,
          }),
        );
        return { funding: f, receipt: r };
      }),
    );
    const target = (await Effect.runPromise(proofs.all)).filter(
      (p) => p.mint === T.targetMintUrl,
    );
    expect(T.availableTotalOf(target)).toBe(receipt.movedAmount);
    expect(await T.pendingOperations(operations, "autoswap")).toEqual([]);
    const srcW = await T.loadMintWallet();
    const srcSt = await srcW.checkProofsStates(
      getDecodedToken(funding.tokenText, [srcW.keysetId]).proofs,
    );
    expect(srcSt.every((s) => s.state === "SPENT")).toBe(true);
    const recvd = await (
      await T.loadMintWallet(T.targetMintUrl)
    ).receive(T.tokenOf(T.toCashuProofs(target), T.targetMintUrl), undefined, {
      type: "random",
    });
    expect(recvd.reduce((s, p) => s + p.amount.toNumber(), 0)).toBeGreaterThan(
      0,
    );
    const seed = T.randomSeed();
    const st = T.durableStorage();
    const tgtW = await T.loadMintWallet(T.targetMintUrl);
    const q = await tgtW.createMintQuoteBolt11(64);
    const pending = await Effect.runPromise(
      st.operations.insert(
        makeNewOperation({
          kind: "autoswap",
          status: "pending",
          mint: T.targetMintUrl,
          unit: S.CurrencyUnit.make("sat"),
          keysetId: S.KeysetId.make(tgtW.keysetId),
          amount: S.Amount.make(64),
          quoteId: S.QuoteId.make(q.quote),
          invoice: S.Bolt11Invoice.make(q.request),
          sourceMint: T.mintUrl,
          createdAt: S.UnixSeconds.make(Math.floor(Date.now() / 1000)),
        }),
      ),
    );
    const resume = () =>
      S.runLinkshu(
        { bip39Seed: seed, ...st.layers },
        Effect.flatMap(S.Autoswap, (a) => a.resumePendingClaims),
      );
    expect(await resume()).toMatchObject([
      {
        status: "claimed",
        amount: 64,
        targetMint: T.targetMintUrl,
        operationId: pending.id,
      },
    ]);
    expect(await resume()).toEqual([]);
    expect(T.availableTotalOf(await Effect.runPromise(st.proofs.all))).toBe(64);
  });
});
