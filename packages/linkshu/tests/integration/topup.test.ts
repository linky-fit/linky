import { Effect } from "effect";
import { createECDH } from "node:crypto";
import {
  Amount,
  QuoteLockingKey,
  Send,
  SendDraft,
  Topup,
  TopupDraft,
  runLinkshu,
} from "../../src";
import {
  availableTotalOf,
  durableStorage,
  loadMintWallet,
  mintUrl,
  pendingOperations,
  randomSeed,
} from "./helpers";

const secp256k1Keypair = () => {
  const ecdh = createECDH("secp256k1");
  ecdh.generateKeys();
  return {
    privkey: QuoteLockingKey.make(ecdh.getPrivateKey("hex").padStart(64, "0")),
    pubkey: ecdh.getPublicKey("hex", "compressed"),
  };
};

describe("topup vertical against the local mint", () => {
  it("locks the quote with NUT-20 and mints it with the key", async () => {
    const { proofs, operations, layers } = durableStorage();
    const { privkey, pubkey } = secp256k1Keypair();

    const { quote, receipt } = await runLinkshu(
      { bip39Seed: randomSeed(), ...layers },
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* (yield* Topup).start(
            new TopupDraft({ mint: mintUrl, amount: Amount.make(48) }),
            { lockingKey: privkey },
          );
          return { quote: handle.quote, receipt: yield* handle.result };
        }),
      ),
    );

    expect(quote.locked).toBe(true);
    const wallet = await loadMintWallet();
    const atMint = await wallet.checkMintQuoteBolt11(quote.quoteId);
    expect(atMint.pubkey).toBe(pubkey);
    expect(atMint.state).toBe("ISSUED");

    expect(receipt.amount).toBe(48);
    expect(availableTotalOf(await Effect.runPromise(proofs.all))).toBe(48);
    expect(await Effect.runPromise(operations.loadAll)).toMatchObject([
      { kind: "topup", status: "done", locked: true },
    ]);
  });

  it("resumes a topup interrupted after quote creation and spends the result", async () => {
    const seed = randomSeed();
    const { proofs, operations, layers } = durableStorage();

    // Run one: the quote is created and persisted, then the runtime dies —
    // closing the scope interrupts the poll before it can mint anything.
    const quote = await runLinkshu(
      { bip39Seed: seed, ...layers },
      Effect.scoped(
        Effect.map(
          Effect.flatMap(Topup, (topup) =>
            topup.start(
              new TopupDraft({ mint: mintUrl, amount: Amount.make(64) }),
            ),
          ),
          (handle) => handle.quote,
        ),
      ),
    );

    expect(quote.invoice.toLowerCase().startsWith("ln")).toBe(true);
    expect(await Effect.runPromise(proofs.all)).toEqual([]);
    const pending = await pendingOperations(operations, "topup");
    expect(pending).toHaveLength(1);
    expect(pending[0]?.quoteId).toBe(quote.quoteId);

    // Run two: nothing in memory, the same storage. The invoice settled while
    // nobody was watching, and the topup finishes itself.
    const { resumed, receipt, sent } = await runLinkshu(
      { bip39Seed: seed, ...layers },
      Effect.scoped(
        Effect.gen(function* () {
          const handles = yield* (yield* Topup).resumePending();
          const first = handles[0];
          if (first === undefined) throw new Error("no pending topup resumed");
          const receipt = yield* first.result;
          // The counter must be past the minted slots, or this collides.
          const sent = yield* (yield* Send).send(
            new SendDraft({
              mint: mintUrl,
              amount: Amount.make(8),
              produceAs: "issued",
            }),
          );
          return { resumed: handles.length, receipt, sent };
        }),
      ),
    );

    expect(resumed).toBe(1);
    expect(receipt.quoteId).toBe(quote.quoteId);
    expect(receipt.amount).toBe(64);
    expect(sent.amount).toBe(8);

    // The topup is closed and the funds are proofs, not a dangling quote.
    expect(await pendingOperations(operations, "topup")).toEqual([]);
    expect(availableTotalOf(await Effect.runPromise(proofs.all))).toBe(
      64 - 8 - sent.feePaid,
    );
  });
});
