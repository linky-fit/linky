import { Effect } from "effect";
import {
  Amount,
  Envelope,
  EnvelopeKey,
  EnvelopeOpenDraft,
  EnvelopeRef,
  ProofStore,
  Receive,
  ReceiveDraft,
  runLinkshu,
} from "../../src";
import type { Bip39Seed } from "../../src";
import { allProofs, amountIn } from "../../src/testing/inventory";
import {
  claimExternally,
  durableStorage,
  fundToken,
  mintUrl,
  randomSeed,
} from "./helpers";

const freshKey = () => EnvelopeKey.make(`test:${crypto.randomUUID()}`);

/** One device: its own stores, the shared seed, funded with `sats`. */
const device = async (seed: Bip39Seed, sats: number) => {
  const storage = durableStorage();
  const run = <A, E>(
    program: Effect.Effect<A, E, Envelope | Receive | ProofStore>,
  ) => runLinkshu({ bip39Seed: seed, ...storage.layers }, program);
  const text = await fundToken(sats);
  await run(
    Effect.flatMap(Receive, (receive) =>
      receive.receive(new ReceiveDraft({ text })),
    ),
  );
  return {
    open: (key: EnvelopeKey, amount: number) =>
      run(
        Effect.flatMap(Envelope, (envelope) =>
          envelope.open(
            new EnvelopeOpenDraft({
              mint: mintUrl,
              key,
              amount: Amount.make(amount),
            }),
          ),
        ),
      ),
    state: (key: EnvelopeKey) =>
      run(
        Effect.flatMap(Envelope, (envelope) =>
          envelope.state(new EnvelopeRef({ mint: mintUrl, key })),
        ),
      ),
    send: (key: EnvelopeKey) =>
      run(
        Effect.flatMap(Envelope, (envelope) =>
          envelope.send(new EnvelopeRef({ mint: mintUrl, key })),
        ),
      ),
    proofs: () => run(allProofs),
  };
};

describe("envelopes against the local mint", () => {
  it("funds a key once: the second wallet with the seed adopts it, whatever amount it asks for", async () => {
    const seed = randomSeed();
    const first = await device(seed, 40);
    const second = await device(seed, 40);
    const key = freshKey();

    const created = await first.open(key, 10);
    const adopted = await second.open(key, 12);

    expect(created.outcome).toBe("created");
    expect(adopted).toMatchObject({
      outcome: "adopted",
      operationId: created.operationId,
      amount: 10,
    });
    // The second wallet's balance funded nothing.
    expect(amountIn(await second.proofs(), "held")).toBe(10);
    expect(await second.state(key)).toMatchObject({
      status: "unspent",
      amount: 10,
    });
    const firstToken = await first.send(key);
    const secondToken = await second.send(key);
    expect(secondToken.tokenText).toBe(firstToken.tokenText);
    await claimExternally(firstToken.tokenText);
    expect((await first.state(key)).status).toBe("spent");
  });

  it("lets one of two wallets opening a key at once fund it", async () => {
    const seed = randomSeed();
    const first = await device(seed, 40);
    const second = await device(seed, 40);
    const key = freshKey();

    const outcomes = await Promise.all([
      first.open(key, 9),
      second.open(key, 9),
    ]);

    expect(outcomes.map((opened) => opened.outcome).sort()).toEqual([
      "adopted",
      "created",
    ]);
  });
});
