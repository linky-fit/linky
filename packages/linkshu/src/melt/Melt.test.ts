import type {
  MeltProofsResponse,
  MeltQuoteBolt11Response,
  MeltQuoteState,
  Proof as CashuProof,
  SendResponse,
} from "@cashu/cashu-ts";
import { Amount, Keyset, MintOperationError } from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import {
  Amount as SatAmount,
  Bip39Seed,
  Bolt11Invoice,
  CurrencyUnit,
  KeysetId,
  NonNegativeAmount,
  OperationId,
  QuoteId,
  MintUrl,
} from "../domain/primitives";
import { deterministicCounterKey } from "../internal/counters";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { CashuSeed } from "../ports/CashuSeed";
import { KeyValueStore } from "../ports/KeyValueStore";
import type { KeyValueStoreService } from "../ports/KeyValueStore";
import { NewOperation, OperationStore } from "../ports/OperationStore";
import type {
  OperationStoreService,
  StoredOperation,
} from "../ports/OperationStore";
import { NewProof, ProofStore } from "../ports/ProofStore";
import type { StoredProof } from "../ports/ProofStore";
import { runOnTestClock } from "../testing/clock";
import {
  fakeKeyChain,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import { recordingInspector } from "../testing/inspector";
import {
  allProofs,
  amountIn,
  proofsIn,
  secretsOf,
  seedProofs,
} from "../testing/inventory";
import { freshStorage } from "../testing/storage";
import type { Storage } from "../testing/storage";
import { MeltDraft, MeltQuote } from "./domain";
import type { MeltResumeResult } from "./domain";
import { Melt } from "./Melt";

const mint = MintUrl.make("https://mint.example");
const counterScope = {
  mint,
  unit: CurrencyUnit.make("sat"),
  keysetId: KeysetId.make(KEYSET_HEX),
};
const counterKey = deterministicCounterKey(counterScope);
const invoice = Bolt11Invoice.make("lnbc1fakeinvoice");
const draft = new MeltDraft({ mint, invoice });

// Batch A (4+2) and batch B (8): 14 sats available at the mint under test.
const proofsA = [proof(4, "src-a1"), proof(2, "src-a2")];
const proofsB = [proof(8, "src-b1")];

const LEGACY_PENDING_MELT_KEY_PREFIX = "linkshu.pendingMelt.";

const futureExpiry = () => Math.floor(Date.now() / 1000) + 600;

const quoteResponse = (
  over?: Partial<MeltQuoteBolt11Response>,
): MeltQuoteBolt11Response => ({
  quote: "quote-1",
  amount: Amount.from(10),
  unit: "sat",
  state: "UNPAID",
  expiry: futureExpiry(),
  request: invoice,
  fee_reserve: Amount.from(2),
  payment_preimage: null,
  ...over,
});

const meltResponse = (
  state: MeltQuoteState,
  change: CashuProof[],
): MeltProofsResponse<MeltQuoteBolt11Response> => ({
  quote: quoteResponse({
    state,
    payment_preimage: state === "PAID" ? "00" : null,
  }),
  change,
  outputData: [],
});

// A swap covering quote 10 + reserve 2 + 1 input fee: melt inputs sum to 13.
const swappedThirteen = (): SendResponse => ({
  keep: [proof(1, "k1")],
  send: [proof(8, "m1"), proof(4, "m2"), proof(1, "m3")],
});

const outputsAlreadySigned = () =>
  new MintOperationError(11005, "outputs have already been signed before");

interface SendCall {
  readonly amount: number;
  readonly secrets: ReadonlyArray<string>;
  readonly includeFees: boolean;
  readonly sendCounter: number;
  readonly keepCounter: number;
}

interface MeltCall {
  readonly quoteId: string;
  readonly secrets: ReadonlyArray<string>;
  readonly counter: number;
}

interface FakeWalletArgs {
  /** The mint's keysets as the wallet knows them; none (fee-free) by default. */
  keysets?: Keyset[];
  /** Replaces the default selection, which spends every offered proof. */
  selectProofsToSend?: LoadedWallet["selectProofsToSend"];
  quote?: () => Promise<MeltQuoteBolt11Response>;
  send?: (call: SendCall) => Promise<SendResponse>;
  melt?: (
    call: MeltCall,
  ) => Promise<MeltProofsResponse<MeltQuoteBolt11Response>>;
  checkQuote?: () => Promise<MeltQuoteBolt11Response>;
  /** NUT-07 state per proof secret; defaults to UNSPENT. */
  stateOf?: (secret: string) => "UNSPENT" | "PENDING" | "SPENT";
  restore?: (
    start: number,
    count: number,
  ) => Promise<{ proofs: CashuProof[]; lastCounterWithSignature?: number }>;
}

const makeWallet = (args: FakeWalletArgs) => {
  const sendCalls: SendCall[] = [];
  const meltCalls: MeltCall[] = [];
  const checkQuoteCalls: string[] = [];
  const quoteCalls: Array<{ invoice: string; amountMsat: unknown }> = [];
  const restoreCalls: Array<{ start: number; count: number }> = [];
  const wallet = fakeWallet({
    keysetId: KEYSET_HEX,
    keyChain: fakeKeyChain(args.keysets ?? []),
    // Spends every offered proof, like a selection that needs them all.
    selectProofsToSend:
      args.selectProofsToSend ??
      ((proofs) => ({
        keep: [],
        send: proofs.map((entry) =>
          proof(Amount.from(entry.amount).toNumber(), entry.secret),
        ),
      })),
    checkProofsStates: (proofs) =>
      Promise.resolve(
        proofs.map((entry) => ({
          Y: entry.secret,
          state: args.stateOf?.(entry.secret) ?? "UNSPENT",
          witness: null,
        })),
      ),
    send: (amount, proofs, config, outputConfig) => {
      const call: SendCall = {
        amount: typeof amount === "number" ? amount : -1,
        secrets: proofs.map((entry) => entry.secret),
        includeFees: config?.includeFees === true,
        sendCounter:
          outputConfig?.send.type === "deterministic"
            ? outputConfig.send.counter
            : -1,
        keepCounter:
          outputConfig?.keep?.type === "deterministic"
            ? outputConfig.keep.counter
            : -1,
      };
      sendCalls.push(call);
      return args.send
        ? args.send(call)
        : Promise.reject(new Error("send not stubbed"));
    },
    restore: (start, count) => {
      restoreCalls.push({ start, count });
      return args.restore
        ? args.restore(start, count)
        : Promise.reject(new Error("restore unavailable"));
    },
    createMeltQuoteBolt11: (quotedInvoice, amountMsat) => {
      quoteCalls.push({ invoice: quotedInvoice, amountMsat });
      return args.quote ? args.quote() : Promise.resolve(quoteResponse());
    },
    checkMeltQuoteBolt11: (quote) => {
      checkQuoteCalls.push(typeof quote === "string" ? quote : quote.quote);
      return args.checkQuote
        ? args.checkQuote()
        : Promise.reject(new Error("checkMeltQuote not stubbed"));
    },
    meltProofsBolt11: (meltQuote, proofsToSend, _config, outputType) => {
      const call: MeltCall = {
        quoteId: meltQuote.quote,
        secrets: proofsToSend.map((entry) => entry.secret),
        counter: outputType?.type === "deterministic" ? outputType.counter : -1,
      };
      meltCalls.push(call);
      return args.melt
        ? args.melt(call)
        : Promise.reject(new Error("melt not stubbed"));
    },
  });
  return {
    wallet,
    sendCalls,
    meltCalls,
    checkQuoteCalls,
    quoteCalls,
    restoreCalls,
  };
};

/** One runtime over the given storage — a second one models a restart. */
const makeHarness = (
  wallet: LoadedWallet,
  storage: Storage = freshStorage(),
) => {
  const inspector = recordingInspector();
  const layer = Melt.layerWithoutDependencies.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            get: () => Effect.succeed(wallet),
          }),
        ),
        Layer.succeed(KeyValueStore, storage.kv),
        Layer.succeed(ProofStore, storage.proofs),
        Layer.succeed(OperationStore, storage.operations),
        CashuSeed.fromBytes(Bip39Seed.make(new Uint8Array(64))),
        inspector.layer,
      ),
    ),
  );
  const run = <A, E>(
    program: Effect.Effect<
      A,
      E,
      Melt | ProofStore | OperationStore | KeyValueStore | WalletInstances
    >,
  ) => Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
  return { run, events: inspector.events };
};

const meltAndInspect = (seeds: ReadonlyArray<ReadonlyArray<CashuProof>>) =>
  Effect.gen(function* () {
    yield* Effect.forEach(seeds, (proofs) => seedProofs(mint, proofs));
    const melt = yield* Melt;
    const kv = yield* KeyValueStore;
    const receipt = yield* Effect.result(melt.melt(draft));
    return {
      receipt,
      proofs: yield* allProofs,
      operations: yield* (yield* OperationStore).loadAll,
      counter: yield* kv.get(counterKey),
    };
  });

const storedProofs = (storage: Storage) =>
  Effect.runPromise(storage.proofs.all);

const meltOperations = (storage: Storage) =>
  Effect.runPromise(storage.operations.loadAll).then((operations) =>
    operations.filter((operation) => operation.kind === "melt"),
  );

const pendingMelts = (storage: Storage) =>
  meltOperations(storage).then((operations) =>
    operations.filter((operation) => operation.status === "pending"),
  );

const onlyMelt = (
  operations: ReadonlyArray<StoredOperation>,
): StoredOperation => {
  const melts = operations.filter((operation) => operation.kind === "melt");
  expect(melts).toHaveLength(1);
  const [only] = melts;
  assert(only !== undefined);
  return only;
};

const availableAmounts = (proofs: ReadonlyArray<StoredProof>) =>
  proofsIn(proofs, "available")
    .map((proof) => proof.amount)
    .sort((a, b) => a - b);

const resumeAndInspect = Effect.gen(function* () {
  const results = yield* (yield* Melt).resumePending;
  return {
    results,
    proofs: yield* allProofs,
    operations: yield* (yield* OperationStore).loadAll,
  };
});

/** A pending melt as releases before the operation inventory stored it. */
const writeLegacyMelt = (storage: Storage) =>
  Effect.runPromise(
    storage.kv.set(
      LEGACY_PENDING_MELT_KEY_PREFIX +
        [mint, "quote-1"].map(encodeURIComponent).join("."),
      JSON.stringify({
        quoteId: "quote-1",
        mint,
        unit: "sat",
        keysetId: KEYSET_HEX,
        invoice,
        amount: 10,
        feeReserve: 2,
        inputsTotal: 13,
        expiresAt: null,
        createdAt: Math.floor(Date.now() / 1000) - 60,
        blankCounter: 66,
      }),
    ),
  );

/**
 * A melt whose request left but whose outcome the process never learned:
 * the response and the follow-up quote check both fail, so the runtime ends
 * with `PaymentPending`, the inputs `held`, and a pending `melt` operation.
 */
const interruptMelt = async (storage: Storage, swap = swappedThirteen()) => {
  const { wallet, meltCalls } = makeWallet({
    send: () => Promise.resolve(swap),
    melt: () => Promise.reject(new TypeError("fetch failed")),
    checkQuote: () => Promise.reject(new TypeError("fetch failed")),
  });
  const exit = await makeHarness(wallet, storage).run(
    meltAndInspect([proofsA, proofsB]),
  );
  assert(Exit.isSuccess(exit));
  assert(exit.value.receipt._tag === "Failure");
  expect(exit.value.receipt.failure._tag).toBe("PaymentPending");
  expect(meltCalls).toHaveLength(1);
  return exit.value;
};

describe("Melt.quote", () => {
  it("asks the mint for the draft's amount in millisats and holds it to that amount", async () => {
    const { wallet, quoteCalls } = makeWallet({});
    const amountless = new MeltDraft({
      mint,
      invoice,
      amount: SatAmount.make(10),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.flatMap(Melt, (melt) => melt.quote(amountless)),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.amount).toBe(10);
    expect(quoteCalls).toEqual([{ invoice, amountMsat: 10_000 }]);

    const other = makeWallet({
      quote: () => Promise.resolve(quoteResponse({ amount: Amount.from(11) })),
    });
    const mismatch = await makeHarness(other.wallet).run(
      Effect.flatMap(Melt, (melt) => Effect.flip(melt.quote(amountless))),
    );
    assert(Exit.isSuccess(mismatch));
    expect(mismatch.value).toMatchObject({ _tag: "MintRejected", mint });
    expect(other.quoteCalls).toEqual([{ invoice, amountMsat: 10_000 }]);
  });
});

describe("Melt.melt", () => {
  it("pays the invoice with exact fee, change, and blank-output accounting", async () => {
    const storage = freshStorage();
    const { wallet, sendCalls, meltCalls } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: async () => {
        // The operation and its held inputs are durable before the request
        // reaches the mint.
        const pending = onlyMelt(await meltOperations(storage));
        expect(pending).toMatchObject({
          status: "pending",
          quoteId: "quote-1",
          amount: 10,
          feeReserve: 2,
          inputsTotal: 13,
          counter: 66,
        });
        const held = proofsIn(await storedProofs(storage), "held");
        expect(secretsOf(held)).toEqual(["m1", "m2", "m3"]);
        expect(held.every((proof) => proof.operationId === pending.id)).toBe(
          true,
        );
        return meltResponse("PAID", [proof(1, "chg")]);
      },
    });
    const { run, events } = makeHarness(wallet, storage);

    const exit = await run(meltAndInspect([proofsA, proofsB]));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations, counter } = exit.value;
    const operation = onlyMelt(operations);
    expect(operation).toMatchObject({ status: "paid", swapFee: 0, feePaid: 2 });

    assert(receipt._tag === "Success");
    expect(receipt.success).toMatchObject({
      mint,
      quoteId: "quote-1",
      paidAmount: 10,
      feeReserve: 2,
      // 13 melt inputs - 10 paid - 1 change.
      feePaid: 2,
      changeAmount: 1,
    });

    // The swap requested amount + feeReserve, fee-inclusive, with disjoint
    // deterministic blocks; the melt derived its blanks right after.
    expect(sendCalls).toEqual([
      {
        amount: 12,
        secrets: ["src-a1", "src-a2", "src-b1"],
        includeFees: true,
        sendCounter: 1,
        keepCounter: 65,
      },
    ]);
    // excess 13 - 10 = 3 -> ceil(log2(3)) = 2 blank slots from counter 66.
    expect(meltCalls).toEqual([
      { quoteId: "quote-1", secrets: ["m1", "m2", "m3"], counter: 66 },
    ]);
    expect(counter).toBe("68");

    // Sources and melt inputs are spent; the swap remainder and the melt
    // change are balance.
    expect(secretsOf(proofsIn(proofs, "available"))).toEqual(["chg", "k1"]);
    expect(secretsOf(proofsIn(proofs, "spent"))).toEqual([
      "m1",
      "m2",
      "m3",
      "src-a1",
      "src-a2",
      "src-b1",
    ]);
    expect(proofsIn(proofs, "held")).toHaveLength(0);

    // No key material: no token text, proof secrets, or invoice in events.
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("cashu");
    expect(serialized).not.toContain("src-a1");
    expect(serialized).not.toContain("lnbc");
  });

  it("fails with InsufficientFunds against amount + feeReserve before swapping", async () => {
    const { wallet, sendCalls } = makeWallet({});
    const { run } = makeHarness(wallet);

    const exit = await run(meltAndInspect([proofsB]));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "InsufficientFunds",
      required: 12,
      available: 8,
    });
    expect(sendCalls).toEqual([]);
    expect(
      exit.value.proofs.every((proof) => proof.state === "available"),
    ).toBe(true);
    expect(exit.value.operations).toEqual([]);
  });

  it("fails with QuoteExpired without touching any proof", async () => {
    const { wallet, sendCalls, meltCalls } = makeWallet({
      quote: () => Promise.resolve(quoteResponse({ expiry: 1000 })),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(meltAndInspect([proofsA, proofsB]));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "QuoteExpired",
      quoteId: "quote-1",
      mint,
    });
    expect(sendCalls).toEqual([]);
    expect(meltCalls).toEqual([]);
    expect(
      exit.value.proofs.every((proof) => proof.state === "available"),
    ).toBe(true);
    expect(exit.value.operations).toEqual([]);
  });

  it("books the swapped inputs immediately without waiting on a busy counter lock", async () => {
    const storage = freshStorage();
    let lockBusy = false;
    const booked = Deferred.makeUnsafe<void>();
    const kv: KeyValueStoreService = {
      ...storage.kv,
      tryAcquireLease: (key, ttlMs) =>
        lockBusy
          ? Effect.succeed(null)
          : storage.kv.tryAcquireLease(key, ttlMs),
    };
    const proofs: typeof storage.proofs = {
      ...storage.proofs,
      write: (batch) =>
        Effect.tap(storage.proofs.write(batch), () =>
          batch.insert?.some((proof) => proof.state === "held")
            ? Effect.sync(() => Deferred.doneUnsafe(booked, Exit.void))
            : Effect.void,
        ),
    };
    const { wallet, meltCalls } = makeWallet({
      send: () => {
        lockBusy = true;
        return Promise.resolve(swappedThirteen());
      },
    });

    const exit = await makeHarness(wallet, { ...storage, kv, proofs }).run(
      Effect.gen(function* () {
        // Timestamps are positive unix seconds; the TestClock starts at 0.
        yield* TestClock.adjust("1000 seconds");
        const fiber = yield* Effect.forkChild(
          meltAndInspect([proofsA, proofsB]),
        );
        // Must book held inputs without advancing the clock past the busy lock.
        yield* Deferred.await(booked);
        const bookedOperations = yield* storage.operations.loadAll;
        const bookedProofs = yield* storage.proofs.loadUnspent;
        const settled = yield* runOnTestClock(Fiber.join(fiber), "1 second");
        return { bookedOperations, bookedProofs, settled };
      }).pipe(Effect.provide(TestClock.layer())),
    );
    assert(Exit.isSuccess(exit));
    expect(onlyMelt(exit.value.bookedOperations)).toMatchObject({
      status: "pending",
      counter: null,
    });
    expect(amountIn(exit.value.bookedProofs, "held")).toBe(13);
    expect(availableAmounts(exit.value.bookedProofs)).toEqual([1]);

    const { settled } = exit.value;
    assert(settled.receipt._tag === "Failure");
    expect(settled.receipt.failure._tag).toBe("CounterLockTimeout");
    expect(meltCalls).toEqual([]);
  });

  it("does not resurrect an already-spent change proof when finishing inline PAID", async () => {
    const storage = freshStorage();
    const { wallet } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: async () => {
        // Simulate a concurrent restore importing and spending the change before
        // the melt response is settled locally.
        const [imported] = await Effect.runPromise(
          storage.proofs.write({
            insert: [
              new NewProof({
                mint,
                unit: CurrencyUnit.make("sat"),
                keysetId: KeysetId.make(KEYSET_HEX),
                amount: SatAmount.make(1),
                secret: "chg",
                C: "02" + "aa".repeat(32),
                dleq: null,
                state: "spent",
                operationId: null,
              }),
            ],
          }),
        );
        expect(imported?.state).toBe("spent");
        return meltResponse("PAID", [proof(1, "chg")]);
      },
    });

    const exit = await makeHarness(wallet, storage).run(
      meltAndInspect([proofsA, proofsB]),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Success");
    expect(exit.value.receipt.success).toMatchObject({
      paidAmount: 10,
      changeAmount: 1,
      feePaid: 2,
    });
    const changeRow = exit.value.proofs.find((p) => p.secret === "chg");
    expect(changeRow?.state).toBe("spent");
  });

  it("recovers a blank-output counter collision via NUT-09 and retries", async () => {
    const { wallet, meltCalls, restoreCalls } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: (call) =>
        call.counter < 100
          ? Promise.reject(outputsAlreadySigned())
          : Promise.resolve(meltResponse("PAID", [proof(1, "chg")])),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
      restore: () =>
        Promise.resolve({ proofs: [], lastCounterWithSignature: 99 }),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(meltAndInspect([proofsA, proofsB]));
    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt._tag).toBe("Success");
    expect(meltCalls.map((call) => call.counter)).toEqual([66, 100]);
    expect(restoreCalls).toEqual([{ start: 66, count: 100 }]);
    expect(exit.value.counter).toBe("102"); // 100 + 2 blank slots
    // The operation remembers the slot of the attempt that went through.
    expect(onlyMelt(exit.value.operations)).toMatchObject({
      status: "paid",
      counter: 100,
    });
  });

  it("honors a paid quote when a concurrent status check settles it before the payment returns an error", async () => {
    const { wallet, meltCalls } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () =>
        Promise.reject(new MintOperationError(0, "inputs already spent")),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "PAID" })),
      restore: () => Promise.resolve({ proofs: [proof(1, "chg")] }),
    });
    const exit = await makeHarness(wallet).run(
      meltAndInspect([proofsA, proofsB]),
    );
    assert(Exit.isSuccess(exit));
    expect(meltCalls).toHaveLength(1);
    expect(exit.value.receipt).toMatchObject({
      _tag: "Success",
      success: { feePaid: 2, changeAmount: 1 },
    });
    expect(onlyMelt(exit.value.operations).status).toBe("paid");
    expect(secretsOf(proofsIn(exit.value.proofs, "available"))).toEqual([
      "chg",
      "k1",
    ]);
  });

  it("holds the inputs when the mint returns an error and cannot confirm the quote", async () => {
    const { wallet } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.reject(new MintOperationError(0, "could not settle")),
      checkQuote: () => Promise.reject(new TypeError("fetch failed")),
    });
    const exit = await makeHarness(wallet).run(
      meltAndInspect([proofsA, proofsB]),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "PaymentPending" },
    });
    expect(onlyMelt(exit.value.operations).status).toBe("pending");
    expect(proofsIn(exit.value.proofs, "held")).toHaveLength(3);
  });

  it.each([
    ["PAID", "Success", "paid", { held: 0, available: ["chg", "k1"] }],
    ["PENDING", "PaymentPending", "pending", { held: 13, available: ["k1"] }],
    [null, "PaymentPending", "pending", { held: 13, available: ["k1"] }],
  ] as const)(
    "sends no second attempt after an output collision while the quote reads %s",
    async (state, result, status, balance) => {
      const { wallet, meltCalls, checkQuoteCalls, restoreCalls } = makeWallet({
        send: () => Promise.resolve(swappedThirteen()),
        melt: () => Promise.reject(outputsAlreadySigned()),
        checkQuote: () =>
          state === null
            ? Promise.reject(new TypeError("fetch failed"))
            : Promise.resolve(quoteResponse({ state })),
        restore: () => Promise.resolve({ proofs: [proof(1, "chg")] }),
      });
      const exit = await makeHarness(wallet).run(
        meltAndInspect([proofsA, proofsB]),
      );
      assert(Exit.isSuccess(exit));
      const { receipt, proofs, operations } = exit.value;
      expect(
        receipt._tag === "Success" ? receipt._tag : receipt.failure._tag,
      ).toBe(result);
      expect(meltCalls).toHaveLength(1);
      expect(checkQuoteCalls).toHaveLength(1);
      // Change comes from the slot of the attempt that paid.
      expect(restoreCalls).toEqual(
        state === "PAID" ? [{ start: 66, count: 2 }] : [],
      );
      expect(onlyMelt(operations)).toMatchObject({ status, counter: 66 });
      expect(amountIn(proofs, "held")).toBe(balance.held);
      expect(secretsOf(proofsIn(proofs, "available"))).toEqual(
        balance.available,
      );
    },
  );

  it.each([
    ["UNPAID", "MintRejected", "failed", 0],
    ["PAID", "Success", "paid", 0],
    [null, "PaymentPending", "pending", 13],
  ] as const)(
    "settles the last colliding attempt by the quote's state: %s",
    async (lastState, result, status, held) => {
      const { wallet, meltCalls, checkQuoteCalls, restoreCalls } = makeWallet({
        send: () => Promise.resolve(swappedThirteen()),
        melt: () => Promise.reject(outputsAlreadySigned()),
        checkQuote: () => {
          const state = meltCalls.length < 5 ? "UNPAID" : lastState;
          return state === null
            ? Promise.reject(new TypeError("fetch failed"))
            : Promise.resolve(quoteResponse({ state }));
        },
        restore: () => Promise.resolve({ proofs: [] }),
      });
      const exit = await makeHarness(wallet).run(
        meltAndInspect([proofsA, proofsB]),
      );
      assert(Exit.isSuccess(exit));
      const { receipt, proofs, operations } = exit.value;
      expect(
        receipt._tag === "Success" ? receipt._tag : receipt.failure._tag,
      ).toBe(result);
      expect(meltCalls).toHaveLength(5);
      expect(checkQuoteCalls).toHaveLength(5);
      expect(onlyMelt(operations)).toMatchObject({
        status,
        counter: meltCalls[4]?.counter,
      });
      if (lastState === "PAID") {
        expect(restoreCalls.at(-1)).toEqual({
          start: meltCalls[4]?.counter,
          count: 2,
        });
      }
      expect(amountIn(proofs, "held")).toBe(held);
      expect(amountIn(proofs, "available")).toBe(status === "failed" ? 14 : 1);
    },
  );

  it("reports a paid melt as pending while its change cannot be restored, and a resume finishes it", async () => {
    const storage = freshStorage();
    let restorable = false;
    const { wallet } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.reject(outputsAlreadySigned()),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "PAID" })),
      restore: () =>
        restorable
          ? Promise.resolve({ proofs: [proof(1, "chg")] })
          : Promise.reject(new TypeError("fetch failed")),
    });
    const { run } = makeHarness(wallet, storage);
    const paid = await run(meltAndInspect([proofsA, proofsB]));
    assert(Exit.isSuccess(paid));
    expect(paid.value.receipt).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "PaymentPending" },
    });
    expect(amountIn(paid.value.proofs, "held")).toBe(13);

    restorable = true;
    const resumed = await run(resumeAndInspect);
    assert(Exit.isSuccess(resumed));
    expect(resumed.value.results).toMatchObject([
      { status: "paid", receipt: { changeAmount: 1 } },
    ]);
    expect(amountIn(resumed.value.proofs, "held")).toBe(0);
  });

  it("releases the inputs of an UNPAID collision when no new slot can be reserved", async () => {
    const storage = freshStorage();
    let lockBusy = false;
    const kv: KeyValueStoreService = {
      ...storage.kv,
      tryAcquireLease: (key, ttlMs) =>
        lockBusy
          ? Effect.succeed(null)
          : storage.kv.tryAcquireLease(key, ttlMs),
    };
    const { wallet, meltCalls, checkQuoteCalls } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => {
        lockBusy = true;
        return Promise.reject(outputsAlreadySigned());
      },
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
    });
    const exit = await makeHarness(wallet, { ...storage, kv }).run(
      Effect.gen(function* () {
        // Timestamps are positive unix seconds; the TestClock starts at 0.
        yield* TestClock.adjust("1000 seconds");
        return yield* runOnTestClock(
          meltAndInspect([proofsA, proofsB]),
          "1 second",
        );
      }).pipe(Effect.provide(TestClock.layer())),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "CounterLockTimeout" },
    });
    expect(meltCalls).toHaveLength(1);
    expect(checkQuoteCalls).toHaveLength(1);
    expect(onlyMelt(exit.value.operations).status).toBe("failed");
    expect(amountIn(exit.value.proofs, "available")).toBe(14);
  });

  it("returns the held inputs to balance on a definitive rejection", async () => {
    const { wallet } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () =>
        Promise.reject(new MintOperationError(20003, "unable to pay invoice")),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(meltAndInspect([proofsA, proofsB]));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations } = exit.value;
    assert(receipt._tag === "Failure");
    expect(receipt.failure).toMatchObject({
      _tag: "MintRejected",
      code: 20003,
    });

    // Nothing lost: the swap remainder and the released inputs are balance.
    const available = proofsIn(proofs, "available");
    expect(secretsOf(available)).toEqual(["k1", "m1", "m2", "m3"]);
    expect(available.every((proof) => proof.operationId === null)).toBe(true);
    expect(proofsIn(proofs, "held")).toHaveLength(0);
    const operation = onlyMelt(operations);
    expect(operation.status).toBe("failed");
    expect(JSON.parse(operation.error ?? "")).toMatchObject({
      _tag: "MintRejected",
      code: 20003,
    });
  });

  it.each(["paid", "rejected"])(
    "keeps the receipt on change and released proofs after a %s swap",
    async (status) => {
      const { wallet } = makeWallet({
        send: () =>
          Promise.resolve({
            ...swappedThirteen(),
            keep: [proof(1, "k1"), proof(1, "untouched")],
          }),
        melt: () =>
          status === "paid"
            ? Promise.resolve(meltResponse("PAID", [proof(1, "chg")]))
            : Promise.reject(
                new MintOperationError(20003, "unable to pay invoice"),
              ),
        checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
      });
      const sourceOperationId = OperationId.make("receive-1");
      const exit = await makeHarness(wallet).run(
        Effect.gen(function* () {
          yield* seedProofs(mint, [
            ...proofsA,
            ...proofsB,
            proof(1, "untouched"),
          ]);
          const sourceProofIds = (yield* allProofs).map((proof) => proof.id);
          yield* Effect.result(
            (yield* Melt).melt(
              new MeltDraft({ ...draft, sourceProofIds, sourceOperationId }),
            ),
          );
          return yield* allProofs;
        }),
      );
      assert(Exit.isSuccess(exit));
      const available = proofsIn(exit.value, "available");
      expect(secretsOf(available)).toEqual(
        status === "paid"
          ? ["chg", "k1", "untouched"]
          : ["k1", "m1", "m2", "m3", "untouched"],
      );
      expect(
        available.every(
          (proof) => proof.sourceOperationId === sourceOperationId,
        ),
      ).toBe(true);
    },
  );

  it("finishes a PENDING payment once the quote turns PAID, reclaiming change", async () => {
    const { wallet, restoreCalls } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.resolve(meltResponse("PENDING", [])),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "PAID" })),
      restore: () => Promise.resolve({ proofs: [proof(1, "chg")] }),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(meltAndInspect([proofsA, proofsB]));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations } = exit.value;
    assert(receipt._tag === "Success");
    expect(receipt.success).toMatchObject({ feePaid: 2, changeAmount: 1 });
    // The change came from re-deriving the melt's own blank range.
    expect(restoreCalls).toEqual([{ start: 66, count: 2 }]);
    expect(proofsIn(proofs, "held")).toHaveLength(0);
    expect(onlyMelt(operations).status).toBe("paid");
  });

  it("keeps the inputs held when the quote check after a lost response says UNPAID: the request may still land", async () => {
    const storage = freshStorage();
    const { wallet } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.reject(new TypeError("fetch failed")),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
    });
    const exit = await makeHarness(wallet, storage).run(
      meltAndInspect([proofsA, proofsB]),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure._tag).toBe("PaymentPending");
    expect(amountIn(exit.value.proofs, "held")).toBe(13);
    expect(onlyMelt(exit.value.operations).status).toBe("pending");
  });

  it("releases the inputs when the quote check after a lost response says UNPAID past the grace window", async () => {
    const storage = freshStorage();
    let reachMelt = () => {};
    const melting = new Promise<void>((resolve) => {
      reachMelt = resolve;
    });
    let dropResponse = () => {};
    const response = new Promise<never>((_, reject) => {
      dropResponse = () => reject(new TypeError("fetch failed"));
    });
    const { wallet } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => {
        reachMelt();
        return response;
      },
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
    });
    const exit = await makeHarness(wallet, storage).run(
      Effect.gen(function* () {
        // Timestamps are positive unix seconds; the TestClock starts at 0.
        yield* TestClock.adjust("1000 seconds");
        const payment = yield* Effect.forkChild(
          meltAndInspect([proofsA, proofsB]),
        );
        yield* Effect.promise(() => melting);
        yield* TestClock.adjust("121 seconds");
        dropResponse();
        return yield* Fiber.join(payment);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure._tag).toBe("PaymentFailed");
    expect(amountIn(exit.value.proofs, "available")).toBe(14);
    expect(await pendingMelts(storage)).toEqual([]);
    expect(onlyMelt(exit.value.operations).status).toBe("unpaid");
  });

  it("sends nothing when the caller's quote already has a melt here that the mint still reads UNPAID", async () => {
    const storage = freshStorage();
    const first = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.reject(new TypeError("fetch failed")),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
    });
    const lost = await makeHarness(first.wallet, storage).run(
      meltAndInspect([proofsA, proofsB]),
    );
    assert(Exit.isSuccess(lost));
    assert(lost.value.receipt._tag === "Failure");
    expect(lost.value.receipt.failure._tag).toBe("PaymentPending");

    const retry = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.resolve(meltResponse("PAID", [])),
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
    });
    const exit = await makeHarness(retry.wallet, storage).run(
      Effect.gen(function* () {
        yield* seedProofs(mint, [proof(16, "src-c1")]);
        return yield* Effect.flip(
          (yield* Melt).melt(
            new MeltDraft({ ...draft, quoteId: QuoteId.make("quote-1") }),
          ),
        );
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value._tag).toBe("PaymentFailed");
    expect(retry.sendCalls).toEqual([]);
    expect(retry.meltCalls).toEqual([]);
    expect(await pendingMelts(storage)).toMatchObject([{ counter: 66 }]);
  });

  it("holds the quote lease before the record lands, so a resume woken by it stays off the mint", async () => {
    const storage = freshStorage();
    const resuming = makeWallet({
      checkQuote: () => Promise.resolve(quoteResponse({ state: "UNPAID" })),
    });
    const resumer = makeHarness(resuming.wallet, storage);
    const resumed: MeltResumeResult[] = [];
    // Runs a resume pass the moment the record lands, before the melt request.
    const operations: OperationStoreService = {
      ...storage.operations,
      insert: (operation) =>
        Effect.tap(storage.operations.insert(operation), () =>
          Effect.promise(() =>
            resumer.run(resumeAndInspect).then((exit) => {
              assert(Exit.isSuccess(exit));
              resumed.push(...exit.value.results);
            }),
          ),
        ),
    };
    const paying = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.resolve(meltResponse("PAID", [proof(1, "chg")])),
    });

    const exit = await makeHarness(paying.wallet, {
      ...storage,
      operations,
    }).run(meltAndInspect([proofsA, proofsB]));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Success");
    expect(resumed).toMatchObject([{ status: "pending" }]);
    expect(resuming.checkQuoteCalls).toEqual([]);
    expect(paying.meltCalls).toHaveLength(1);
    expect(onlyMelt(exit.value.operations).status).toBe("paid");
  });
});

/** A keyset, by default the bound one at 100 ppk, publishing keys for powers of two. */
const feeKeyset = (id = KEYSET_HEX, ppk = 100): Keyset => {
  const keyset = new Keyset(id, "sat", true, ppk);
  const keys: Record<number, string> = {};
  for (let amount = 1; amount <= 512; amount *= 2) {
    keys[amount] = "02" + "ab".repeat(32);
  }
  keyset.keys = keys;
  return keyset;
};

const quoted = new MeltQuote({
  quoteId: QuoteId.make("quote-1"),
  mint,
  amount: SatAmount.make(10),
  feeReserve: NonNegativeAmount.make(2),
  expiresAt: null,
});

describe("Melt.cost", () => {
  it("adds the input fees of the funding swap and of the melt inputs", async () => {
    const { wallet, sendCalls } = makeWallet({ keysets: [feeKeyset()] });
    const exit = await makeHarness(wallet).run(
      Effect.gen(function* () {
        yield* seedProofs(mint, [...proofsA, ...proofsB]);
        return yield* (yield* Melt).cost(quoted);
      }),
    );
    assert(Exit.isSuccess(exit));
    // Inputs for 12 split 8+4, plus 1 for their fee: 13. The swap spends up
    // to all three stored proofs: 1 more.
    expect(exit.value).toMatchObject({ inputFee: 2, maxTotal: 14 });
    expect(sendCalls).toEqual([]);
  });

  it("leaves out proofs worth no more than their own fee, which the swap never picks", async () => {
    const oldKeysetId = "00" + "cd".repeat(7);
    const dust = ["old-1", "old-2"].map((secret) => ({
      ...proof(1, secret),
      id: oldKeysetId,
    }));
    const { wallet } = makeWallet({
      keysets: [feeKeyset(), feeKeyset(oldKeysetId, 2_000)],
    });
    const exit = await makeHarness(wallet).run(
      Effect.gen(function* () {
        yield* seedProofs(mint, [...proofsA, ...proofsB, ...dust]);
        return yield* (yield* Melt).cost(quoted);
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value).toMatchObject({
      inputFee: 2,
      maxTotal: 14,
      spendable: [...proofsA, ...proofsB].reduce(
        (sum, { amount }) => sum + Number(amount),
        0,
      ),
    });
  });
});

describe("Melt.melt with a maximum total", () => {
  const meltWithin = (
    maxTotal: number,
    selectProofsToSend?: LoadedWallet["selectProofsToSend"],
  ) => {
    const { wallet, sendCalls } = makeWallet({
      keysets: [feeKeyset()],
      ...(selectProofsToSend === undefined ? {} : { selectProofsToSend }),
      send: () => Promise.resolve({ keep: [], send: swappedThirteen().send }),
      melt: () => Promise.resolve(meltResponse("PAID", [])),
    });
    const harness = makeHarness(wallet);
    return harness
      .run(
        Effect.gen(function* () {
          yield* seedProofs(mint, [...proofsA, ...proofsB]);
          const receipt = yield* Effect.result(
            (yield* Melt).melt(
              new MeltDraft({
                mint,
                invoice,
                maxTotal: SatAmount.make(maxTotal),
              }),
            ),
          );
          return { receipt, proofs: yield* allProofs };
        }),
      )
      .then((exit) => ({ exit, sendCalls, events: harness.events }));
  };

  it("fails before swapping when the fees would exceed it", async () => {
    const { exit, sendCalls, events } = await meltWithin(13);
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "MaxTotalExceeded",
      total: 14,
      maxTotal: 13,
    });
    const failed = events.filter((event) => event._tag === "OperationFailed");
    expect(JSON.stringify([exit.value.receipt.failure, failed])).not.toContain(
      "quote-1",
    );
    expect(sendCalls).toEqual([]);
    expect(proofsIn(exit.value.proofs, "available")).toHaveLength(3);
  });

  it("fails before swapping when a proof's keyset fee is unknown", async () => {
    const { exit, sendCalls } = await meltWithin(14, () => {
      throw new Error("Could not get fee. No keyset found for keyset id: 00");
    });
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure._tag).toBe("PaymentFailed");
    expect(sendCalls).toEqual([]);
    expect(proofsIn(exit.value.proofs, "available")).toHaveLength(3);
  });

  it("pays within it and reports the swap's fee next to the Lightning fee", async () => {
    const { exit } = await meltWithin(14);
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Success");
    // 14 left the balance: 1 swap fee, 13 melt inputs for a 10 sat invoice.
    expect(exit.value.receipt.success).toMatchObject({
      paidAmount: 10,
      feePaid: 3,
      swapFee: 1,
      changeAmount: 0,
    });
  });
});

describe("Melt.resumePending", () => {
  it("finishes a paid melt at once on a fresh runtime, reclaiming change from the recorded blank slots", async () => {
    const storage = freshStorage();
    await interruptMelt(storage);

    const resuming = makeWallet({
      checkQuote: () => Promise.resolve(quoteResponse({ state: "PAID" })),
      restore: () => Promise.resolve({ proofs: [proof(1, "chg")] }),
    });
    const { run, events } = makeHarness(resuming.wallet, storage);
    const exit = await run(resumeAndInspect);
    assert(Exit.isSuccess(exit));

    const { results, proofs, operations } = exit.value;
    const operation = onlyMelt(operations);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      quoteId: "quote-1",
      mint,
      operationId: operation.id,
      amount: 10,
      status: "paid",
      receipt: { paidAmount: 10, feePaid: 2, changeAmount: 1 },
    });
    expect(resuming.restoreCalls).toEqual([{ start: 66, count: 2 }]);
    expect(resuming.meltCalls).toEqual([]);
    // The swap remainder and the change are balance; the inputs are gone.
    expect(secretsOf(proofsIn(proofs, "available"))).toEqual(["chg", "k1"]);
    expect(proofsIn(proofs, "held")).toHaveLength(0);
    expect(operation.status).toBe("paid");

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("cashu");
    expect(serialized).not.toContain("lnbc");
  });

  it("keeps the funding fee and counts previously stored change only once on resume", async () => {
    const storage = freshStorage();
    await interruptMelt(storage, { ...swappedThirteen(), keep: [] });
    const change = proof(1, "chg");
    const { wallet } = makeWallet({
      checkQuote: () => Promise.resolve(quoteResponse({ state: "PAID" })),
      restore: () => Promise.resolve({ proofs: [change] }),
    });
    const exit = await makeHarness(wallet, storage).run(
      Effect.gen(function* () {
        yield* seedProofs(mint, [change]);
        return yield* resumeAndInspect;
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(onlyMelt(exit.value.operations)).toMatchObject({
      status: "paid",
      swapFee: 1,
      feePaid: 2,
    });
    expect(exit.value.results[0]?.receipt).toMatchObject({
      swapFee: 1,
      feePaid: 2,
      changeAmount: 1,
    });
    expect(availableAmounts(exit.value.proofs)).toEqual([1]);
  });

  it("keeps a PAID melt open while the blank slot of its attempt has not synced", async () => {
    const storage = freshStorage();
    await interruptMelt(storage);
    const [pending] = await pendingMelts(storage);
    assert(pending !== undefined);
    await Effect.runPromise(
      storage.operations.insert(
        new NewOperation({ ...pending, counter: null }),
      ),
    );

    const resuming = makeWallet({
      checkQuote: () => Promise.resolve(quoteResponse({ state: "PAID" })),
      restore: () => Promise.resolve({ proofs: [proof(1, "chg")] }),
    });
    const exit = await makeHarness(resuming.wallet, storage).run(
      resumeAndInspect,
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.results).toMatchObject([{ status: "pending" }]);
    expect(resuming.restoreCalls).toEqual([]);
    expect(proofsIn(exit.value.proofs, "held")).toHaveLength(3);
    expect(onlyMelt(exit.value.operations).status).toBe("pending");
  });

  it("keeps the operation when the mint gives no answer, even past the quote expiry", async () => {
    const storage = freshStorage();
    await interruptMelt(storage);

    const resuming = makeWallet({
      checkQuote: () => Promise.reject(new TypeError("fetch failed")),
    });
    const { run } = makeHarness(resuming.wallet, storage);
    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.adjust("48 hours");
        return yield* resumeAndInspect;
      }).pipe(Effect.provide(TestClock.layer())),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.results[0]).toMatchObject({ status: "unresolved" });
    expect(proofsIn(exit.value.proofs, "held")).toHaveLength(3);
    expect(onlyMelt(exit.value.operations).status).toBe("pending");
  });

  it("carries a legacy key-value record over into a melt operation", async () => {
    const storage = freshStorage();
    await writeLegacyMelt(storage);

    const resuming = makeWallet({
      checkQuote: () => Promise.resolve(quoteResponse({ state: "PAID" })),
      restore: () => Promise.resolve({ proofs: [proof(1, "chg")] }),
    });
    const exit = await makeHarness(resuming.wallet, storage).run(
      resumeAndInspect,
    );
    assert(Exit.isSuccess(exit));
    const operation = onlyMelt(exit.value.operations);
    expect(operation).toMatchObject({
      kind: "melt",
      status: "paid",
      mint,
      quoteId: "quote-1",
      amount: 10,
      feeReserve: 2,
      inputsTotal: 13,
      counter: 66,
    });
    expect(exit.value.results[0]).toMatchObject({
      status: "paid",
      operationId: operation.id,
      receipt: { changeAmount: 1 },
    });
    // The carried-over blank slot is what the reclaim scans.
    expect(resuming.restoreCalls).toEqual([{ start: 66, count: 2 }]);
    expect(
      await Effect.runPromise(
        storage.kv.listKeys(LEGACY_PENDING_MELT_KEY_PREFIX),
      ),
    ).toEqual([]);
  });
});

describe("persisted melt quotes", () => {
  it("uses the persisted quote and rejects an invoice mismatch before swapping", async () => {
    const { wallet, sendCalls, checkQuoteCalls } = makeWallet({
      quote: () => Promise.reject(new Error("must not issue another quote")),
      checkQuote: () =>
        Promise.resolve(quoteResponse({ request: "lnbc1another" })),
    });
    const { run } = makeHarness(wallet);
    const result = await run(
      Effect.flatMap(Melt, (melt) =>
        Effect.flip(
          melt.melt(
            new MeltDraft({ ...draft, quoteId: QuoteId.make("quote-1") }),
          ),
        ),
      ),
    );
    assert(Exit.isSuccess(result));
    expect(result.value).toMatchObject({
      _tag: "MintRejected",
      detail: "melt quote does not match invoice",
    });
    expect(checkQuoteCalls).toEqual(["quote-1"]);
    expect(sendCalls).toEqual([]);
  });
  it("pays an uppercase invoice with the quote the mint returned in lowercase", async () => {
    const { wallet, meltCalls } = makeWallet({
      send: () => Promise.resolve(swappedThirteen()),
      melt: () => Promise.resolve(meltResponse("PAID", [])),
      checkQuote: () => Promise.resolve(quoteResponse()),
    });
    const { run } = makeHarness(wallet);
    const result = await run(
      Effect.gen(function* () {
        yield* seedProofs(mint, proofsA);
        yield* seedProofs(mint, proofsB);
        return yield* (yield* Melt).melt(
          new MeltDraft({
            mint,
            invoice: Bolt11Invoice.make(invoice.toUpperCase()),
            quoteId: QuoteId.make("quote-1"),
          }),
        );
      }),
    );
    assert(Exit.isSuccess(result));
    expect(result.value.paidAmount).toBe(10);
    expect(meltCalls).toHaveLength(1);
  });
});
