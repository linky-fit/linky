import { Mint, Wallet } from "@cashu/cashu-ts";
import type { MintQuoteBolt11Response } from "@cashu/cashu-ts";
import { Effect, Option } from "effect";
import { createECDH } from "node:crypto";
import {
  Amount,
  Bolt11Invoice,
  PaidQuoteDraft,
  QuoteId,
  QuoteLockingKey,
  Send,
  SendDraft,
  Topup,
  TopupDraft,
  UnixSeconds,
  runLinkshu,
} from "../../src";
import { deterministicCounterKey } from "../../src/internal/counters";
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

  it("mints a quote two unsynced devices claim at once exactly one time", async () => {
    const seed = randomSeed();
    const starter = durableStorage();
    await runLinkshu(
      { bip39Seed: seed, ...starter.layers },
      Effect.scoped(
        Effect.flatMap(Topup, (topup) =>
          topup.start(
            new TopupDraft({ mint: mintUrl, amount: Amount.make(64) }),
          ),
        ),
      ),
    );
    const [pending] = await pendingOperations(starter.operations, "topup");
    if (pending === undefined) throw new Error("no pending topup");

    // The record synced, nothing after it does; the counters drifted apart.
    const devices = [durableStorage(), durableStorage()] as const;
    for (const { operations } of devices)
      await Effect.runPromise(operations.insert(pending));
    await Effect.runPromise(
      devices[1].kv.set(
        deterministicCounterKey({
          mint: pending.mint,
          unit: pending.unit,
          keysetId: pending.keysetId ?? expect.fail("no keyset"),
        }),
        "201",
      ),
    );
    const outcomes = await Promise.all(
      devices.map(({ layers }) =>
        runLinkshu(
          { bip39Seed: seed, ...layers },
          Effect.scoped(
            Effect.gen(function* () {
              const [handle] = yield* (yield* Topup).resumePending();
              if (handle === undefined) throw new Error("nothing resumed");
              // The loser would wait 30 s for a sync that never comes.
              return yield* Effect.timeoutOption(handle.result, "8 seconds");
            }),
          ),
        ),
      ),
    );

    expect(
      outcomes.flatMap((outcome) =>
        Option.isSome(outcome) ? [outcome.value.amount] : [],
      ),
    ).toEqual([64]);
    const totals = await Promise.all(
      devices.map(async ({ proofs }) =>
        availableTotalOf(await Effect.runPromise(proofs.all)),
      ),
    );
    expect(totals.sort()).toEqual([0, 64]);
    const statuses = await Promise.all(
      devices.map(async ({ operations }) =>
        (await Effect.runPromise(operations.loadAll)).map(
          ({ status }) => status,
        ),
      ),
    );
    expect(statuses.flat().sort()).toEqual(["done", "pending"]);
  });
});

// A quote created by someone else (here: directly through cashu-ts, standing
// in for an npub.cash server) and settled by the FakeWallet backend.
describe("adopting externally paid quotes against the local mint", () => {
  const loadWallet = async () => {
    const wallet = new Wallet(new Mint(mintUrl), { unit: "sat" });
    await wallet.loadMint();
    return wallet;
  };

  const draftOf = (
    quote: MintQuoteBolt11Response,
    amount: number,
    locked: boolean,
  ) =>
    new PaidQuoteDraft({
      quoteId: QuoteId.make(quote.quote),
      mint: mintUrl,
      amount: Amount.make(amount),
      invoice: Bolt11Invoice.make(quote.request),
      expiresAt: quote.expiry ? UnixSeconds.make(quote.expiry) : null,
      locked,
    });

  it("mints a NUT-20 locked quote with its key and rejects it without", async () => {
    const seed = randomSeed();
    const { proofs, layers } = durableStorage();
    const { privkey, pubkey } = secp256k1Keypair();
    const wallet = await loadWallet();
    const quote = await wallet.createLockedMintQuote(40, pubkey);
    const draft = draftOf(quote, 40, true);

    const withoutKey = await runLinkshu(
      { bip39Seed: seed, ...layers },
      Effect.flatMap(Topup, (topup) => Effect.result(topup.adopt(draft))),
    );
    assert(withoutKey._tag === "Failure");
    expect(withoutKey.failure._tag).toBe("MintRejected");

    const withKey = await runLinkshu(
      { bip39Seed: seed, ...layers },
      Effect.flatMap(Topup, (topup) =>
        Effect.result(topup.adopt(draft, { lockingKey: privkey })),
      ),
    );
    assert(withKey._tag === "Success");
    expect(withKey.success.amount).toBe(40);

    const stored = await Effect.runPromise(proofs.all);
    expect(stored.every((proof) => proof.state === "available")).toBe(true);
    expect(availableTotalOf(stored)).toBe(40);
  });
});
