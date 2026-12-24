import type {
  Proof as CashuProof,
  OutputConfig,
  SendResponse,
} from "@cashu/cashu-ts";
import {
  getP2PKExpectedWitnessPubkeys,
  MintInfo as CashuMintInfo,
  Keyset,
  MintOperationError,
} from "@cashu/cashu-ts";
import { Effect, Exit, Layer } from "effect";
import { TestClock } from "effect/testing";
import {
  UnixSeconds,
  Amount as SendAmount,
  CurrencyUnit,
  KeysetId,
  MintUrl,
} from "../domain/primitives";
import { P2pkPubkey } from "../domain/p2pk";
import { deterministicCounterKey } from "../internal/counters";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { inMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import { inMemoryOperationStore } from "../ports/inMemoryOperationStore";
import { inMemoryProofStore } from "../ports/inMemoryProofStore";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import type { StoredProof } from "../ports/ProofStore";
import {
  answerProofStates,
  fakeKeyChain,
  fakeMintInfo,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import { runOnTestClock } from "../testing/clock";
import { recordingInspector } from "../testing/inspector";
import {
  allProofs,
  proofsIn,
  secretsOf,
  seedProofs,
} from "../testing/inventory";
import { decodeTokenText, parseTokenText } from "../token/codec";
import { TokenTransfer } from "../token/domain";
import { SendDraft } from "./domain";
import { Send } from "./Send";

const mint = MintUrl.make("https://mint.example");
const otherMint = "https://other.example";
const counterKey = deterministicCounterKey({
  mint,
  unit: CurrencyUnit.make("sat"),
  keysetId: KeysetId.make(KEYSET_HEX),
});

// 4 + 2 + 8: 14 sats available at the mint under test.
const sourceProofs = [
  proof(4, "src-a1"),
  proof(2, "src-a2"),
  proof(8, "src-b1"),
];

const outputsAlreadySigned = () =>
  new MintOperationError(11005, "outputs have already been signed before");

const POWERS_OF_TWO = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];

/** The bound keyset at `inputFeePpk`, publishing keys for `denominations`. */
const feeKeyset = (
  inputFeePpk: number,
  denominations: ReadonlyArray<number> = POWERS_OF_TWO,
): Keyset => {
  const keyset = new Keyset(KEYSET_HEX, "sat", true, inputFeePpk);
  const keys: Record<number, string> = {};
  for (const amount of denominations) keys[amount] = "02" + "ab".repeat(32);
  keyset.keys = keys;
  return keyset;
};

interface FakeWalletArgs {
  /** The mint's keysets as the wallet knows them; none (fee-free) by default. */
  keysets?: Keyset[];
  send?: (call: SendCall) => Promise<SendResponse>;
  restore?: () => Promise<{
    proofs: CashuProof[];
    lastCounterWithSignature?: number;
  }>;
}

interface SendCall {
  readonly amount: number;
  readonly secrets: ReadonlyArray<string>;
  readonly sendCounter: number;
  readonly keepCounter: number;
  readonly includeFees?: true;
}

const makeWallet = (args: FakeWalletArgs) => {
  const sendCalls: SendCall[] = [];
  const restoreCalls: Array<{ start: number; count: number }> = [];
  const wallet = fakeWallet({
    keysetId: KEYSET_HEX,
    keyChain: fakeKeyChain(args.keysets),
    checkProofsStates: answerProofStates(),
    send: (amount, proofs, config, outputConfig) => {
      const call: SendCall = {
        amount: typeof amount === "number" ? amount : -1,
        secrets: proofs.map((entry) => entry.secret),
        sendCounter:
          outputConfig?.send.type === "deterministic"
            ? outputConfig.send.counter
            : -1,
        keepCounter:
          outputConfig?.keep?.type === "deterministic"
            ? outputConfig.keep.counter
            : -1,
        ...(config?.includeFees === true ? { includeFees: true } : {}),
      };
      sendCalls.push(call);
      return args.send
        ? args.send(call)
        : Promise.reject(new Error("send not stubbed"));
    },
    restore: (start, count) => {
      restoreCalls.push({ start, count });
      return args.restore
        ? args.restore()
        : Promise.reject(new Error("restore unavailable"));
    },
  });
  return { wallet, sendCalls, restoreCalls };
};

const makeHarness = (
  wallet: LoadedWallet,
  proofStore: Layer.Layer<ProofStore> = inMemoryProofStore,
) => {
  const inspector = recordingInspector();
  const layer = Send.layerWithoutDependencies.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            get: () => Effect.succeed(wallet),
          }),
        ),
        inMemoryKeyValueStore,
        proofStore,
        inMemoryOperationStore,
        inspector.layer,
      ),
    ),
  );
  const run = <A, E>(
    program: Effect.Effect<
      A,
      E,
      Send | ProofStore | OperationStore | KeyValueStore | WalletInstances
    >,
  ) => Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
  return { run, events: inspector.events };
};

interface Seed {
  readonly mint: string;
  readonly proofs: ReadonlyArray<CashuProof>;
}

const sendAndInspect = (
  draft: SendDraft,
  seeds: ReadonlyArray<Seed> = [{ mint, proofs: sourceProofs }],
) =>
  Effect.gen(function* () {
    yield* Effect.forEach(seeds, (seed) => seedProofs(seed.mint, seed.proofs));
    const send = yield* Send;
    const kv = yield* KeyValueStore;
    const receipt = yield* Effect.result(send.send(draft));
    return {
      receipt,
      proofs: yield* allProofs,
      operations: yield* (yield* OperationStore).loadAll,
      counter: yield* kv.get(counterKey),
    };
  });

const allAvailable = (proofs: ReadonlyArray<StoredProof>): boolean =>
  proofs.every((p) => p.state === "available");

const draft = (amount: number, produceAs: "issued" | "pending" = "issued") =>
  new SendDraft({ mint, amount: SendAmount.make(amount), produceAs });

describe("Send.replacementAmounts", () => {
  it("sizes both neighbours without spending and leaves room for both swaps at the same mint", async () => {
    const { wallet, sendCalls } = makeWallet({
      keysets: [feeKeyset(100)],
      send: async () => ({
        send: [16, 8, 4, 2, 1].map((n) =>
          proof(n, String(n).padStart(64, "0")),
        ),
        keep: [],
      }),
    });
    const result = await makeHarness(wallet).run(
      Effect.gen(function* () {
        yield* seedProofs(mint, [proof(32, "funding")]);
        const send = yield* Send;
        const receipt = yield* send.send(draft(31));
        const transfer = new TokenTransfer({
          id: receipt.operationId,
          kind: "send",
          status: "issued",
          tokenText: receipt.tokenText,
          amount: receipt.amount,
          unit: receipt.unit,
          mint,
          error: null,
          createdAt: UnixSeconds.make(1),
        });
        yield* seedProofs(otherMint, [proof(64, "other")]);
        const limited = yield* send.replacementAmounts(transfer, 480);
        yield* seedProofs(mint, [proof(8, "more")]);
        const both = yield* send.replacementAmounts(transfer, 480);
        const tiny = yield* send.replacementAmounts(transfer, 135);
        return { limited, both, tiny };
      }),
    );
    expect(result).toEqual(
      Exit.succeed({ limited: [24], both: [24, 32], tiny: [] }),
    );
    expect(sendCalls).toHaveLength(1);
  });
});

describe("Send.send", () => {
  it("swaps with disjoint counter blocks, books the transfer, change, and spent inputs", async () => {
    // keep mixes passthrough (a1) with one fresh change output (k1).
    const { wallet, sendCalls } = makeWallet({
      send: () =>
        Promise.resolve({
          keep: [proof(4, "src-a1"), proof(4, "k1")],
          send: [proof(4, "s1"), proof(1, "s2")],
        }),
    });
    const { run, events } = makeHarness(wallet);

    const exit = await run(
      sendAndInspect(draft(5), [
        { mint, proofs: sourceProofs },
        { mint: otherMint, proofs: [proof(16, "src-o1")] },
      ]),
    );
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations, counter } = exit.value;

    assert(receipt._tag === "Success");
    expect(receipt.success.mint).toBe(mint);
    expect(receipt.success.unit).toBe("sat");
    expect(receipt.success.amount).toBe(5);
    expect(receipt.success.changeAmount).toBe(8);
    // 14 offered - 5 sent - 8 kept.
    expect(receipt.success.feePaid).toBe(1);
    expect(parseTokenText(receipt.success.tokenText)?.amount).toBe(5);

    expect(sendCalls).toEqual([
      {
        amount: 5,
        secrets: ["src-a1", "src-a2", "src-b1"],
        sendCounter: 1,
        keepCounter: 65,
      },
    ]);
    // Send block (64) fully burned + 1 fresh keep output.
    expect(counter).toBe("66");

    // The passthrough input, the fresh change, and the foreign-mint proof
    // are balance; the consumed inputs are spent; the sent proofs are out.
    expect(secretsOf(proofsIn(proofs, "available"))).toEqual([
      "k1",
      "src-a1",
      "src-o1",
    ]);
    expect(secretsOf(proofsIn(proofs, "spent"))).toEqual(["src-a2", "src-b1"]);
    const handedOut = proofsIn(proofs, "handedOut");
    expect(secretsOf(handedOut)).toEqual(["s1", "s2"]);
    expect(
      handedOut.every((p) => p.operationId === receipt.success.operationId),
    ).toBe(true);

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      id: receipt.success.operationId,
      kind: "send",
      status: "issued",
      mint,
      amount: 5,
      keysetId: KEYSET_HEX,
      counter: null,
      counterAfterSwap: 66,
      tokenText: receipt.success.tokenText,
      error: null,
    });

    // No key material: neither token text nor proof secrets in any event.
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("cashu");
    expect(serialized).not.toContain("s1");
    expect(serialized).not.toContain("src-a1");
  });

  it("carries the sent proofs with full v2 keyset ids, which the token text alone loses", async () => {
    const v2KeysetId = "01" + "ab".repeat(32);
    const sent = [proof(4, "s1"), proof(2, "s2")].map((sentProof) => ({
      ...sentProof,
      id: v2KeysetId,
    }));
    const { wallet } = makeWallet({
      send: () => Promise.resolve({ keep: [], send: sent }),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(sendAndInspect(draft(6, "pending")));
    assert(Exit.isSuccess(exit));
    const { receipt } = exit.value;
    assert(receipt._tag === "Success");

    expect(receipt.success.proofs).toMatchObject([
      { id: v2KeysetId, amount: 4, secret: "s1" },
      { id: v2KeysetId, amount: 2, secret: "s2" },
    ]);
    expect(decodeTokenText(receipt.success.tokenText)).toBeNull();
    expect(
      decodeTokenText(receipt.success.tokenText, [v2KeysetId])?.proofs,
    ).toEqual(receipt.success.proofs);
  });

  it("counts the proofs the keyset's own denominations force", async () => {
    // Only a 1-sat key: 3 sats swap into 1 + 1 + 1, which cost 3 at 1000 ppk.
    const { wallet, sendCalls } = makeWallet({
      keysets: [feeKeyset(1000, [1])],
    });
    const { run } = makeHarness(wallet);

    const exit = await run(sendAndInspect(draft(3)));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "AmountConsumedByFee",
      amount: 3,
      fee: 3,
    });
    expect(sendCalls).toEqual([]);
  });

  it("adds the recipient's redemption fee when asked, so the recipient nets the amount", async () => {
    // At 100 ppk a 1-sat token costs its recipient 1 sat; the swap pays it on top.
    const { wallet, sendCalls } = makeWallet({
      keysets: [feeKeyset(100)],
      send: () => Promise.reject(new Error("mint down")),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(
      sendAndInspect(
        new SendDraft({
          mint,
          amount: SendAmount.make(1),
          produceAs: "pending",
          includeRecipientFee: true,
        }),
      ),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure._tag).toBe("MintRejected");
    expect(sendCalls).toMatchObject([{ amount: 1, includeFees: true }]);
  });

  it("refuses a fee-inclusive send the balance cannot cover, before any mint call", async () => {
    const { wallet, sendCalls } = makeWallet({ keysets: [feeKeyset(1000)] });
    const { run } = makeHarness(wallet);

    const exit = await run(
      sendAndInspect(
        new SendDraft({
          mint,
          amount: SendAmount.make(14),
          produceAs: "pending",
          includeRecipientFee: true,
        }),
      ),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "InsufficientFunds",
      available: 14,
    });
    expect(sendCalls).toEqual([]);
  });

  it("holds a send to its maximum, refusing coins that cost more before anything moves", async () => {
    const { wallet, sendCalls } = makeWallet({
      keysets: [feeKeyset(500)],
      send: () => Promise.reject(new Error("mint down")),
    });
    const coin = proof(32, "coin");
    // Covers the send alone and free of fees, but the mint holds it back.
    const heldBack = { ...proof(16, "held-back"), id: "00ffffffffffffff" };
    const stored = [coin, heldBack];
    const { run } = makeHarness({
      ...wallet,
      selectProofsToSend: () => ({ send: [coin], keep: [] }),
      checkProofsStates: answerProofStates((secret) =>
        secret === "held-back" ? "PENDING" : "UNSPENT",
      ),
    });
    const fields = {
      mint,
      amount: SendAmount.make(9),
      produceAs: "pending",
      includeRecipientFee: true,
    } as const;
    const within = (maxTotal: number) =>
      sendAndInspect(
        new SendDraft({ ...fields, maxTotal: SendAmount.make(maxTotal) }),
        [{ mint, proofs: stored }],
      );

    const cost = await run(
      Effect.gen(function* () {
        yield* seedProofs(mint, stored);
        return yield* (yield* Send).cost(new SendDraft(fields));
      }),
    );
    assert(Exit.isSuccess(cost));
    expect(cost.value.spendable).toBe(32);

    const over = await run(within(cost.value.maxTotal - 1));
    assert(Exit.isSuccess(over));
    assert(over.value.receipt._tag === "Failure");
    expect(over.value.receipt.failure).toMatchObject({
      _tag: "MaxTotalExceeded",
      total: cost.value.maxTotal,
    });
    expect(allAvailable(over.value.proofs)).toBe(true);
    expect(sendCalls).toEqual([]);

    await run(within(cost.value.maxTotal));
    expect(sendCalls).toHaveLength(1);
  });

  it("gives up pricing at a mint that never answers", async () => {
    const { wallet } = makeWallet({});
    const { run } = makeHarness({
      ...wallet,
      checkProofsStates: () => new Promise(() => {}),
    });
    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1 second");
        yield* seedProofs(mint, sourceProofs);
        const cost = (yield* Send).cost(draft(4));
        return yield* runOnTestClock(Effect.flip(cost), "5 seconds");
      }).pipe(Effect.provide(TestClock.layer())),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value._tag).toBe("MintUnreachable");
  });

  it("recovers a stale counter via NUT-09 restore and retries", async () => {
    const { wallet, sendCalls, restoreCalls } = makeWallet({
      send: (call) =>
        call.sendCounter < 40
          ? Promise.reject(outputsAlreadySigned())
          : Promise.resolve({
              keep: [proof(9, "k1")],
              send: [proof(4, "s1")],
            }),
      restore: () =>
        Promise.resolve({ proofs: [], lastCounterWithSignature: 39 }),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(sendAndInspect(draft(4)));
    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt._tag).toBe("Success");
    expect(sendCalls.map((call) => call.sendCounter)).toEqual([1, 40]);
    expect(sendCalls[1]?.keepCounter).toBe(104);
    expect(restoreCalls).toEqual([{ start: 1, count: 100 }]);
    expect(exit.value.counter).toBe("105"); // 40 + 64 + 1 fresh keep output
  });

  it("bounds duplicate-output retries and preserves the inventory on rejection", async () => {
    const { wallet, sendCalls, restoreCalls } = makeWallet({
      send: () =>
        Promise.reject(new MintOperationError(11008, "Duplicate outputs")),
      restore: () => Promise.resolve({ proofs: [] }),
    });
    const { run } = makeHarness(wallet);
    const exit = await run(sendAndInspect(draft(4)));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "MintRejected",
      code: 11008,
    });
    expect(sendCalls.map((call) => call.sendCounter)).toEqual([
      1, 129, 257, 385, 513,
    ]);
    expect(restoreCalls).toHaveLength(5);
    expect(allAvailable(exit.value.proofs)).toBe(true);
  });
});

describe("Send.send with lockTo", () => {
  const lockTo = P2pkPubkey.make(
    "02" + "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  );
  const lockingWallet = (nut11: boolean) => {
    const outputConfigs: Array<OutputConfig | undefined> = [];
    const wallet = fakeWallet({
      keyChain: fakeKeyChain([feeKeyset(0)]),
      getMintInfo: () =>
        new CashuMintInfo({
          ...fakeMintInfo().cache,
          nuts: { ...fakeMintInfo().cache.nuts, "11": { supported: nut11 } },
        }),
      checkProofsStates: answerProofStates(),
      send: (_amount, _proofs, _config, outputConfig) => {
        outputConfigs.push(outputConfig);
        return Promise.resolve({
          keep: [proof(8, "k1")],
          send: [proof(4, "locked-1"), proof(1, "locked-2")],
        });
      },
    });
    return { wallet, outputConfigs };
  };
  const lockedDraft = new SendDraft({
    mint,
    amount: SendAmount.make(5),
    produceAs: "pending",
    lockTo,
  });

  it("swaps into outputs locked to the key and keeps the counter for change only", async () => {
    const { wallet, outputConfigs } = lockingWallet(true);
    const exit = await makeHarness(wallet).run(sendAndInspect(lockedDraft));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, counter } = exit.value;

    assert(receipt._tag === "Success");
    expect(receipt.success.lockTo).toBe(lockTo);
    const [config] = outputConfigs;
    assert(config?.send.type === "custom");
    expect(
      config.send.data.map((output) =>
        getP2PKExpectedWitnessPubkeys(new TextDecoder().decode(output.secret)),
      ),
    ).toEqual(config.send.data.map(() => [lockTo]));
    expect(config.keep).toEqual({ type: "deterministic", counter: 1 });
    // Only the one fresh change output used a counter slot.
    expect(counter).toBe("2");
    expect(exit.value.operations[0]?.counterAfterSwap).toBe(2);
    expect(secretsOf(proofsIn(proofs, "handedOut"))).toEqual([
      "locked-1",
      "locked-2",
    ]);
  });

  it("refuses a mint that does not advertise NUT-11 before touching proofs", async () => {
    const { wallet, outputConfigs } = lockingWallet(false);
    const exit = await makeHarness(wallet).run(sendAndInspect(lockedDraft));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs } = exit.value;

    assert(receipt._tag === "Failure");
    expect(receipt.failure._tag).toBe("LockingUnsupported");
    expect(outputConfigs).toEqual([]);
    expect(allAvailable(proofs)).toBe(true);
  });
});
