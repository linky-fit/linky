import { Effect } from "effect";
import * as S from "../../src";
import { allProofs, amountIn } from "../../src/testing/harness";
import * as T from "./helpers";

const freshKey = () => S.EnvelopeKey.make(`test:${crypto.randomUUID()}`);
const device = async (seed: S.Bip39Seed, sats = 40) => {
  const st = T.durableStorage();
  const run = <A, E>(p: Effect.Effect<A, E, S.LinkshuServices>) =>
    S.runLinkshu({ bip39Seed: seed, ...st.layers }, p);
  const text = await T.fundToken(sats);
  await run(
    Effect.flatMap(S.Receive, (r) => r.receive(new S.ReceiveDraft({ text }))),
  );
  const ref = (key: S.EnvelopeKey) =>
    new S.EnvelopeRef({ mint: T.mintUrl, key });
  const env = <A, E>(fn: (e: S.Envelope["Service"]) => Effect.Effect<A, E>) =>
    run(Effect.flatMap(S.Envelope, fn));
  return {
    open: (key: S.EnvelopeKey, amount: number) =>
      env((e) =>
        e.open(
          new S.EnvelopeOpenDraft({
            mint: T.mintUrl,
            key,
            amount: S.Amount.make(amount),
          }),
        ),
      ),
    state: (key: S.EnvelopeKey) => env((e) => e.state(ref(key))),
    send: (key: S.EnvelopeKey) => env((e) => e.send(ref(key))),
    release: (key: S.EnvelopeKey) => env((e) => e.release(ref(key))),
    melt: (key: S.EnvelopeKey, invoice: S.EnvelopeMeltDraft["invoice"]) =>
      run(
        Effect.flatMap(S.Melt, (m) =>
          m.meltEnvelope(
            new S.EnvelopeMeltDraft({ mint: T.mintUrl, key, invoice }),
          ),
        ),
      ),
    proofs: () => run(allProofs),
  };
};

describe("envelopes against the local mint", () => {
  it("funds a key once across wallets, races cleanly, restores on losing melt, and releases", async () => {
    const seed = T.randomSeed();
    const [a, b] = [await device(seed), await device(seed)];
    const k1 = freshKey();
    const created = await a.open(k1, 10);
    expect(created.outcome).toBe("created");
    expect(await b.open(k1, 12)).toMatchObject({
      outcome: "adopted",
      operationId: created.operationId,
      amount: 10,
    });
    expect(amountIn(await b.proofs(), "held")).toBe(10);
    const [t1, t2] = [await a.send(k1), await b.send(k1)];
    expect(t2.tokenText).toBe(t1.tokenText);
    await T.claimExternally(t1.tokenText);
    expect((await a.state(k1)).status).toBe("spent");
    const rSeed = T.randomSeed();
    const [r1, r2] = [await device(rSeed), await device(rSeed)];
    const rk = freshKey();
    const outcomes = (await Promise.all([r1.open(rk, 9), r2.open(rk, 9)]))
      .map((o) => o.outcome)
      .sort();
    expect(outcomes).toEqual(["adopted", "created"]);
    const mSeed = T.randomSeed();
    const [win, lose] = [await device(mSeed), await device(mSeed)];
    const mk = freshKey();
    const opened = await win.open(mk, 8);
    await lose.open(mk, 8);
    const before = T.availableTotalOf(await lose.proofs());
    await win.melt(mk, await T.invoiceFor(8));
    await expect(lose.melt(mk, await T.invoiceFor(8))).rejects.toThrow();
    const lps = await lose.proofs();
    expect(
      lps
        .filter((p) => p.state === "held")
        .every((p) => p.operationId === opened.operationId),
    ).toBe(true);
    expect(before - T.availableTotalOf(lps)).toBeLessThanOrEqual(2);
    expect((await lose.state(mk)).status).toBe("spent");
    const rel = await device(T.randomSeed());
    const relKey = freshKey();
    await rel.open(relKey, 16);
    expect([
      (await rel.release(relKey)).amount,
      (await rel.state(relKey)).status,
    ]).toEqual([15, "spent"]);
    expect((await rel.open(relKey, 16)).outcome).toBe("adopted");
  });
});
