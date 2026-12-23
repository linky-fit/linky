import { getPubKeyFromPrivKey } from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { Effect } from "effect";
import {
  Amount,
  Mints,
  P2pkUnlockingKey,
  parseP2pkPubkey,
  ProofStore,
  Receive,
  ReceiveDraft,
  runLinkshu,
  Send,
  SendDraft,
} from "../../src";
import { p2pkPubkeyOf } from "../../src/domain/p2pk";
import { LOCKED_SEND_KEY_PREFIX } from "../../src/send/internal/lockedSend";
import { allProofs } from "../../src/testing/inventory";
import {
  availableTotalOf,
  durableStorage,
  fundToken,
  inputFee,
  mintUrl,
  randomSeed,
} from "./helpers";

/** A key whose own point has odd y, the case an x-only (Nostr) lock must survive. */
const oddKey = (): P2pkUnlockingKey => {
  for (;;) {
    const secret = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    if (bytesToHex(getPubKeyFromPrivKey(hexToBytes(secret))).startsWith("03")) {
      return P2pkUnlockingKey.make(secret);
    }
  }
};

describe("P2PK-locked tokens against the local mint", () => {
  it("sends to an x-only key and only that key's holder receives it", async () => {
    const ownerKey = oddKey();
    const xOnly = bytesToHex(getPubKeyFromPrivKey(hexToBytes(ownerKey))).slice(
      2,
    );
    const lockTo = parseP2pkPubkey(xOnly);
    assert(lockTo !== null);
    const funded = await fundToken(32);

    const sent = await runLinkshu(
      { bip39Seed: randomSeed() },
      Effect.gen(function* () {
        expect((yield* (yield* Mints).info(mintUrl)).supportsP2pk).toBe(true);
        yield* (yield* Receive).receive(new ReceiveDraft({ text: funded }));
        return yield* (yield* Send).send(
          new SendDraft({
            mint: mintUrl,
            amount: Amount.make(8),
            produceAs: "pending",
            lockTo,
          }),
        );
      }),
    );
    expect(sent.lockTo).toBe(lockTo);

    const outcome = await runLinkshu(
      { bip39Seed: randomSeed() },
      Effect.gen(function* () {
        const receive = yield* Receive;
        const draft = new ReceiveDraft({ text: sent.tokenText });
        const withoutKey = yield* Effect.result(receive.receive(draft));
        const received = yield* receive.receive(draft, {
          unlockingKey: ownerKey,
        });
        return { withoutKey, received };
      }),
    );

    assert(outcome.withoutKey._tag === "Failure");
    expect(outcome.withoutKey.failure._tag).toBe("TokenLocked");
    expect(outcome.received.amount).toBe(8 - inputFee(sent.proofs.length));
  });

  it.each([
    { name: "ran", late: false },
    { name: "is still on its way", late: true },
  ])(
    "pays once when a send's answer is lost and its swap $name",
    async ({ late }) => {
      const ownerKey = oddKey();
      const lockTo = p2pkPubkeyOf(ownerKey);
      const funded = await fundToken(64);
      const storage = durableStorage();
      const seed = randomSeed();
      const draft = new SendDraft({
        mint: mintUrl,
        amount: Amount.make(8),
        produceAs: "pending",
        lockTo,
        includeRecipientFee: true,
      });
      const wallet = <A, E>(
        program: Effect.Effect<A, E, Send | Receive | ProofStore>,
      ) => runLinkshu({ bip39Seed: seed, ...storage.layers }, program);
      await wallet(
        Effect.flatMap(Receive, (receive) =>
          receive.receive(new ReceiveDraft({ text: funded })),
        ),
      );

      const realFetch = globalThis.fetch;
      const requests: Array<Parameters<typeof fetch>> = [];
      vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
        if (!String(args[0]).endsWith("/v1/swap")) return realFetch(...args);
        requests.push(args);
        if (!late) await realFetch(...args);
        throw new TypeError("fetch failed");
      });
      const lost = await wallet(
        Effect.flatMap(Send, (send) => Effect.result(send.send(draft))),
      ).finally(() => vi.unstubAllGlobals());
      const [recordKey] = await Effect.runPromise(
        storage.kv.listKeys(LOCKED_SEND_KEY_PREFIX),
      );
      assert(recordKey !== undefined);
      const record = await Effect.runPromise(storage.kv.get(recordKey));
      assert(record !== null);
      const [request] = requests;
      assert(lost._tag === "Failure" && request !== undefined);

      // Two retries at once: one finishes the lost payment, the other is new.
      const retried = await wallet(
        Effect.flatMap(Send, (send) =>
          Effect.all([send.send(draft), send.send(draft)], {
            concurrency: 2,
          }),
        ),
      );
      // A crash after booking leaves the record; its token is not sent again.
      await Effect.runPromise(storage.kv.set(recordKey, record));
      const next = await wallet(
        Effect.flatMap(Send, (send) => send.send(draft)),
      );
      const sent = [...retried, next];
      if (late) expect((await realFetch(...request)).ok).toBe(false);

      const received = await runLinkshu(
        { bip39Seed: randomSeed() },
        Effect.flatMap(Receive, (receive) =>
          Effect.forEach(sent, ({ tokenText }) =>
            receive.receive(new ReceiveDraft({ text: tokenText }), {
              unlockingKey: ownerKey,
            }),
          ),
        ),
      );
      expect(received.every(({ amount }) => amount >= draft.amount)).toBe(true);
      const { cost, balance } = await wallet(
        Effect.gen(function* () {
          const cost = yield* (yield* Send).cost(draft);
          return { cost, balance: availableTotalOf(yield* allProofs) };
        }),
      );
      // Three payments left the 64 funded, not four; every swap costs a sat or two.
      expect(balance).toBeGreaterThanOrEqual(64 - 3 * cost.maxTotal - 3);
    },
  );
});
