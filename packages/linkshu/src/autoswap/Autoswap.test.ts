import type {
  MintQuoteBolt11Response,
  Proof as CashuProof,
} from "@cashu/cashu-ts";
import {
  Amount as CashuAmount,
  Keyset,
  MintOperationError,
} from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber, Layer } from "effect";
import { InsufficientFunds, MaxTotalExceeded } from "../domain/errors";
import {
  Amount,
  Bolt11Invoice,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  NonNegativeAmount,
  QuoteId,
  UnixSeconds,
} from "../domain/primitives";
import { MeltQuote, MeltReceipt } from "../melt/domain";
import type { MeltDraft, MeltError } from "../melt/domain";
import { Melt } from "../melt/Melt";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import type { StoredOperation } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import {
  answerProofStates,
  fakeKeyChain,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import { recordingInspector } from "../testing/inspector";
import { seedProofs } from "../testing/inventory";
import { freshStorage } from "../testing/storage";
import type { Storage } from "../testing/storage";
import { Autoswap } from "./Autoswap";
import { AutoswapDraft } from "./domain";
import { autoswapRecords } from "./internal/autoswapRecords";

const sourceMint = MintUrl.make("https://source.example");
const targetMint = MintUrl.make("https://target.example");
const sat = CurrencyUnit.make("sat");
const draft = new AutoswapDraft({ sourceMint, targetMint });

const invoice = "lnbc1pexampleinvoice";
const targetQuoteId = "target-quote-1";

const LEGACY_PENDING_CLAIM_KEY_PREFIX = "linkshu.pendingAutoswapClaim.";

/** 100 sat sitting at the source mint. */
const sourceProofs = [
  proof(64, "src-a"),
  proof(32, "src-b"),
  proof(4, "src-c"),
];

const mintedProofs = [proof(64, "tgt-a"), proof(32, "tgt-b")];

const mintQuoteResponse = (
  state: "UNPAID" | "PAID" | "ISSUED",
  quote: string = targetQuoteId,
): MintQuoteBolt11Response => ({
  quote,
  request: invoice,
  unit: "sat",
  amount: CashuAmount.from(96),
  state,
  expiry: null,
});

interface FakeWalletArgs {
  /** One entry per `checkMintQuoteBolt11` call; the last one repeats. */
  readonly states?: ReadonlyArray<"UNPAID" | "PAID" | "ISSUED">;
  /** Replaces the state sequence entirely when set. */
  readonly check?: (quote: string) => Promise<MintQuoteBolt11Response>;
  readonly mintProofs?: (counter: number) => Promise<CashuProof[]>;
  readonly restore?: () => Promise<{
    proofs: CashuProof[];
    lastCounterWithSignature?: number;
  }>;
  /** Input fee of the bound keyset at both mints; none published when unset. */
  readonly inputFeePpk?: number;
  /** Awaited before a mint quote or NUT-07 check answers. */
  readonly beforeQuoteOrCheck?: () => Promise<void>;
  /** Told the amount of every mint quote, as the invoice it issues asks for it. */
  readonly onMintQuote?: (amount: number) => void;
}

const makeWallets = (args: FakeWalletArgs) => {
  const quotedAmounts: number[] = [];
  const mintCounters: number[] = [];
  const restoreCalls: Array<{ start: number; count: number }> = [];
  let checks = 0;
  const beforeQuoteOrCheck = () =>
    args.beforeQuoteOrCheck?.() ?? Promise.resolve();
  const answerStates = answerProofStates();
  const wallet = (): LoadedWallet =>
    fakeWallet({
      keysetId: KEYSET_HEX,
      keyChain: fakeKeyChain(
        args.inputFeePpk === undefined
          ? []
          : [new Keyset(KEYSET_HEX, "sat", true, args.inputFeePpk)],
      ),
      checkProofsStates: (proofs) =>
        beforeQuoteOrCheck().then(() => answerStates(proofs)),
      // Every quote gets its own id, so each sizing attempt is its own
      // operation: target-quote-1, target-quote-2, ...
      createMintQuoteBolt11: (amount) => {
        quotedAmounts.push(typeof amount === "number" ? amount : -1);
        args.onMintQuote?.(typeof amount === "number" ? amount : -1);
        const quoteId = `target-quote-${quotedAmounts.length}`;
        return beforeQuoteOrCheck().then(() =>
          mintQuoteResponse("UNPAID", quoteId),
        );
      },
      checkMintQuoteBolt11: (quote) => {
        if (args.check !== undefined) return args.check(quote);
        const states = args.states ?? ["PAID"];
        const state = states[Math.min(checks, states.length - 1)] ?? "PAID";
        checks += 1;
        return Promise.resolve(mintQuoteResponse(state));
      },
      mintProofsBolt11: (_amount, _quote, _config, outputType) => {
        const counter =
          outputType?.type === "deterministic" ? outputType.counter : -1;
        mintCounters.push(counter);
        return args.mintProofs
          ? args.mintProofs(counter)
          : Promise.resolve(mintedProofs);
      },
      restore: (start, count) => {
        restoreCalls.push({ start, count });
        return args.restore
          ? args.restore()
          : Promise.reject(new Error("restore unavailable"));
      },
    });
  return { wallet, quotedAmounts, mintCounters, restoreCalls };
};

/**
 * The melt vertical stands in for the source-side payment under test. A melt
 * quote asks for the last mint quote's amount and reserves 4 sat.
 */
const makeMelt = (
  outcomes: ReadonlyArray<
    (amountPaid: number) => Effect.Effect<MeltReceipt, MeltError>
  >,
) => {
  const invoices: string[] = [];
  const drafts: MeltDraft[] = [];
  const quotedInvoices: string[] = [];
  let invoiceAmount = 50;
  const service = Melt.of({
    status: () => Effect.succeed("UNPAID"),
    cost: () => Effect.die("autoswap prices the source itself"),
    quote: (draft: MeltDraft) => {
      quotedInvoices.push(draft.invoice);
      return Effect.succeed(
        new MeltQuote({
          quoteId: QuoteId.make("melt-quote-1"),
          mint: draft.mint,
          amount: Amount.make(invoiceAmount),
          feeReserve: NonNegativeAmount.make(4),
          expiresAt: null,
        }),
      );
    },
    resumePending: Effect.succeed([]),
    meltEnvelope: () => Effect.die("not under test"),
    melt: (draft: MeltDraft) => {
      const index = invoices.length;
      invoices.push(draft.invoice);
      drafts.push(draft);
      const outcome = outcomes[Math.min(index, outcomes.length - 1)];
      if (outcome === undefined) return Effect.die("no melt outcome");
      return outcome(index);
    },
  });
  const onMintQuote = (amount: number) => {
    invoiceAmount = amount;
  };
  return { service, invoices, drafts, quotedInvoices, onMintQuote };
};

const paidReceipt = (): Effect.Effect<MeltReceipt, InsufficientFunds> =>
  Effect.succeed(
    new MeltReceipt({
      mint: sourceMint,
      quoteId: QuoteId.make("melt-quote-1"),
      paidAmount: Amount.make(96),
      feeReserve: NonNegativeAmount.make(4),
      feePaid: NonNegativeAmount.make(2),
      changeAmount: NonNegativeAmount.make(0),
    }),
  );

/** What `Melt` reports when the invoice is priced above the balance. */
const short = (
  required: number,
): Effect.Effect<MeltReceipt, InsufficientFunds> =>
  Effect.fail(
    new InsufficientFunds({
      mint: sourceMint,
      required: Amount.make(required),
      available: NonNegativeAmount.make(100),
    }),
  );

/** One runtime over the given storage — a second one models a restart. */
const makeHarness = (
  storage: Storage,
  walletArgs: FakeWalletArgs,
  melt: ReturnType<typeof makeMelt>,
) => {
  const inspector = recordingInspector();
  const wallets = makeWallets({
    onMintQuote: melt.onMintQuote,
    ...walletArgs,
  });
  const layer = Autoswap.layerWithoutDependencies.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            get: () => Effect.succeed(wallets.wallet()),
          }),
        ),
        Layer.succeed(Melt, melt.service),
        Layer.succeed(KeyValueStore, storage.kv),
        Layer.succeed(ProofStore, storage.proofs),
        Layer.succeed(OperationStore, storage.operations),
        inspector.layer,
      ),
    ),
  );
  const run = <A, E>(program: Effect.Effect<A, E, Autoswap>) =>
    Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
  return { run, events: inspector.events, ...wallets };
};

const seedSource = (storage: Storage) =>
  Effect.runPromise(
    seedProofs(sourceMint, sourceProofs).pipe(
      Effect.provide(Layer.succeed(ProofStore, storage.proofs)),
    ),
  );

const claimOperations = (storage: Storage) =>
  Effect.runPromise(storage.operations.loadAll).then((operations) =>
    operations.filter((operation) => operation.kind === "autoswap"),
  );

const pendingClaims = (storage: Storage) =>
  claimOperations(storage).then((operations) =>
    operations.filter((operation) => operation.status === "pending"),
  );

const onlyClaim = async (storage: Storage): Promise<StoredOperation> => {
  const operations = await claimOperations(storage);
  expect(operations).toHaveLength(1);
  const [only] = operations;
  assert(only !== undefined);
  return only;
};

const targetProofs = (storage: Storage) =>
  Effect.runPromise(storage.proofs.all).then((proofs) =>
    proofs.filter((proof) => proof.mint === targetMint),
  );

/** A pending `autoswap` operation written the way the flow writes its own. */
const writePendingClaim = (
  storage: Storage,
  counter: number | null,
  createdAt: number = Math.floor(Date.now() / 1000),
  quoteId: string = targetQuoteId,
) =>
  Effect.runPromise(
    autoswapRecords({
      kv: storage.kv,
      operationStore: storage.operations,
      inspector: recordingInspector().service,
    }).create({
      quoteId: QuoteId.make(quoteId),
      mint: targetMint,
      unit: sat,
      keysetId: KeysetId.make(KEYSET_HEX),
      amount: Amount.make(96),
      invoice: Bolt11Invoice.make(invoice),
      sourceMint,
      expiresAt: null,
      createdAt: UnixSeconds.make(createdAt),
      counter,
    }),
  );

const claimDraft = Effect.flatMap(Autoswap, (autoswap) =>
  autoswap.claim(draft),
);
const claimAmount = (amount: number) =>
  Effect.flatMap(Autoswap, (autoswap) =>
    autoswap.claim(
      new AutoswapDraft({
        sourceMint,
        targetMint,
        amount: Amount.make(amount),
      }),
    ),
  );
/** A move the user confirmed at most `maxFromSource` leaving the source for. */
const claimWithin = (maxFromSource: number, amount?: number) =>
  Effect.flatMap(Autoswap, (autoswap) =>
    autoswap.claim(
      new AutoswapDraft({
        sourceMint,
        targetMint,
        maxFromSource: Amount.make(maxFromSource),
        ...(amount === undefined ? {} : { amount: Amount.make(amount) }),
      }),
    ),
  );
const estimateAmount = (amount: number) =>
  Effect.flatMap(Autoswap, (autoswap) =>
    autoswap.estimate(
      new AutoswapDraft({
        sourceMint,
        targetMint,
        amount: Amount.make(amount),
      }),
    ),
  );
const resume = Effect.flatMap(
  Autoswap,
  (autoswap) => autoswap.resumePendingClaims,
);

describe("Autoswap.claim", () => {
  it("melts the source balance into available proofs at the target mint", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(claimDraft);

    assert(Exit.isSuccess(exit));
    expect(exit.value.sourceMint).toBe(sourceMint);
    expect(exit.value.targetMint).toBe(targetMint);
    expect(exit.value.movedAmount).toBe(96);
    expect(exit.value.feePaid).toBe(2);

    // The whole spendable balance was quoted at the target, and the invoice
    // it produced is the one the melt paid.
    expect(harness.quotedAmounts).toEqual([100]);
    expect(melt.invoices).toEqual([invoice]);

    const proofs = await targetProofs(storage);
    expect(proofs).toHaveLength(2);
    expect(proofs.every((proof) => proof.state === "available")).toBe(true);
    // A finished claim leaves no pending work behind.
    expect(await onlyClaim(storage)).toMatchObject({
      id: exit.value.operationId,
      status: "done",
      sourceMint,
      counter: 1,
    });

    expect(
      harness.events.some(
        (event) =>
          event._tag === "QuoteStateChanged" && event.flow === "autoswap",
      ),
    ).toBe(true);
    expect(harness.events).toContainEqual(
      expect.objectContaining({
        _tag: "ProofsChanged",
        mint: targetMint,
        to: "available",
        amount: 96,
        reason: "autoswap",
      }),
    );
    expect(
      harness.events.some(
        (event) =>
          event._tag === "OperationSucceeded" &&
          event.name === "autoswap.claim",
      ),
    ).toBe(true);
  });

  it("steps the amount down by the shortfall the melt reports", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    // The first attempt learns the mint's 5 sat fee reserve the hard way.
    const melt = makeMelt([() => short(105), paidReceipt]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(claimDraft);

    assert(Exit.isSuccess(exit));
    expect(harness.quotedAmounts).toEqual([100, 95]);
    expect(melt.invoices).toHaveLength(2);
    // The abandoned attempt's operation is closed: nothing was ever paid
    // for it. The second one carried the funds.
    expect(await claimOperations(storage)).toMatchObject([
      { quoteId: "target-quote-1", amount: 100, status: "failed" },
      { quoteId: "target-quote-2", amount: 95, status: "done" },
    ]);
  });

  it("fails with InsufficientFunds when fees eat the whole balance", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([() => short(100_000)]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(Effect.result(claimDraft));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("InsufficientFunds");
    expect(await pendingClaims(storage)).toEqual([]);
    expect(
      (await claimOperations(storage)).every(
        (operation) => operation.status === "failed",
      ),
    ).toBe(true);
    expect(await targetProofs(storage)).toEqual([]);
  });

  it("keeps the claim when the melt paid but the mint response was lost", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(
      storage,
      {
        states: ["PAID"],
        mintProofs: () => Promise.reject(new TypeError("Failed to fetch")),
      },
      melt,
    );

    const exit = await harness.run(Effect.result(claimDraft));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("MintUnreachable");
    // The funds are at the target mint; the operation is what gets them out.
    expect(await pendingClaims(storage)).toMatchObject([{ counter: 1 }]);
    expect(await targetProofs(storage)).toEqual([]);
  });
});

describe("Autoswap.claim with an explicit amount", () => {
  it("moves exactly the requested amount in one attempt", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(claimAmount(50));

    assert(Exit.isSuccess(exit));
    expect(harness.quotedAmounts).toEqual([50]);
    expect(melt.invoices).toEqual([invoice]);
    // Without a limit the melt prices the invoice itself, as it always did.
    expect(melt.quotedInvoices).toEqual([]);
    expect(melt.drafts[0]?.quoteId).toBeUndefined();
    expect(await onlyClaim(storage)).toMatchObject({
      amount: 50,
      status: "done",
    });
  });

  it("quotes the target while it checks the source's proof states", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    // Both calls wait on a two-party barrier, which never opens if the claim
    // awaits the NUT-07 check before it asks the target for a quote.
    let arrived = 0;
    let release = () => {};
    const bothStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const harness = makeHarness(
      storage,
      {
        states: ["PAID"],
        beforeQuoteOrCheck: async () => {
          arrived += 1;
          if (arrived === 2) release();
          await bothStarted;
        },
      },
      makeMelt([paidReceipt]),
    );

    const exit = await harness.run(claimAmount(50));

    assert(Exit.isSuccess(exit));
    expect(arrived).toBe(2);
    expect(harness.quotedAmounts).toEqual([50]);
  });

  it("fails without paying or recording when the amount and input fee exceed the balance", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    // 1000 ppk over three proofs: a 3 sat input fee.
    const harness = makeHarness(
      storage,
      { states: ["PAID"], inputFeePpk: 1000 },
      melt,
    );

    const exit = await harness.run(Effect.result(claimAmount(98)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure).toMatchObject({
      _tag: "InsufficientFunds",
      required: 101,
      available: 100,
    });
    // The quote was asked for alongside the balance check and is left unpaid.
    expect(harness.quotedAmounts).toEqual([98]);
    expect(melt.invoices).toEqual([]);
    expect(await claimOperations(storage)).toEqual([]);
  });

  it("surfaces the melt's shortage without stepping down", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([() => short(105)]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(Effect.result(claimAmount(100)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure).toMatchObject({
      _tag: "InsufficientFunds",
      required: 105,
    });
    expect(harness.quotedAmounts).toEqual([100]);
    expect(await pendingClaims(storage)).toEqual([]);
  });
});

describe("Autoswap.claim within maxFromSource", () => {
  it("sweeps only the confirmed amount when the source holds more", async () => {
    const storage = freshStorage();
    // 100 sat at the source, of which the user confirmed moving 80.
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(claimWithin(80));

    assert(Exit.isSuccess(exit));
    // 80 plus the 4 sat reserve exceeds the limit, so the sweep steps down
    // to 76 before writing anything, and the melt pays the quote it checked.
    expect(harness.quotedAmounts).toEqual([80, 76]);
    expect(melt.drafts).toMatchObject([{ quoteId: "melt-quote-1" }]);
    expect(await onlyClaim(storage)).toMatchObject({
      amount: 76,
      status: "done",
    });
  });

  it("fails before writing or melting when the fresh price exceeds the limit", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(Effect.result(claimWithin(53, 50)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure).toMatchObject({
      _tag: "InsufficientFunds",
      required: 54,
      available: 53,
    });
    expect(melt.quotedInvoices).toEqual([invoice]);
    expect(melt.invoices).toEqual([]);
    expect(await claimOperations(storage)).toEqual([]);
  });

  it("counts the melt's input fees against the limit", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    // Three proofs at 300 ppk: a 1 sat input fee, and a 1 sat allowance.
    const harness = makeHarness(
      storage,
      { states: ["PAID"], inputFeePpk: 300 },
      melt,
    );

    const exit = await harness.run(Effect.result(claimWithin(54, 50)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    // 50 + 4 reserve + 1 input fee: 55 against the 54 confirmed, reported
    // less the allowance as the melt's own shortage would be.
    expect(exit.value.failure).toMatchObject({
      _tag: "InsufficientFunds",
      required: 54,
      available: 54,
    });
    expect(melt.invoices).toEqual([]);
    expect(await claimOperations(storage)).toEqual([]);
  });

  it("closes the claim when the melt refuses its maximum total before sending", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    // The source's proofs changed after the limit check, so the melt's own
    // selection prices its inputs above the limit and sends nothing.
    const melt = makeMelt([
      () =>
        Effect.fail(
          new MaxTotalExceeded({
            mint: sourceMint,
            quoteId: QuoteId.make("melt-quote-1"),
            total: Amount.make(55),
            maxTotal: Amount.make(54),
          }),
        ),
    ]);
    const harness = makeHarness(storage, { states: ["UNPAID"] }, melt);

    const exit = await harness.run(Effect.result(claimWithin(54, 50)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("MaxTotalExceeded");
    expect(await onlyClaim(storage)).toMatchObject({ status: "failed" });
    const resumed = await harness.run(
      Effect.flatMap(Autoswap, (autoswap) => autoswap.resumePendingClaims),
    );
    assert(Exit.isSuccess(resumed));
    expect(resumed.value).toEqual([]);
  });

  it("moves an amount priced within the limit", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, { states: ["PAID"] }, melt);

    const exit = await harness.run(claimWithin(54, 50));

    assert(Exit.isSuccess(exit));
    // The melt pays the quote checked here and is held to the limit itself.
    expect(melt.drafts).toMatchObject([
      { quoteId: "melt-quote-1", maxTotal: 54 },
    ]);
    expect(await onlyClaim(storage)).toMatchObject({
      amount: 50,
      status: "done",
    });
  });
});

describe("Autoswap.estimate", () => {
  it("adds the melt's cost, Lightning fee reserve and input fees, to the amount", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    // Three proofs at 1000 ppk: 3 sat to spend them all.
    const harness = makeHarness(storage, { inputFeePpk: 1000 }, melt);

    const exit = await harness.run(estimateAmount(50));

    assert(Exit.isSuccess(exit));
    expect(exit.value).toMatchObject({
      sourceMint,
      targetMint,
      amount: 50,
      lightningFeeReserve: 4,
      inputFee: 3,
      totalFromSource: 57,
    });
    // Priced against the target's invoice; nothing paid, nothing recorded.
    expect(harness.quotedAmounts).toEqual([50]);
    expect(melt.quotedInvoices).toEqual([invoice]);
    expect(melt.invoices).toEqual([]);
    expect(await claimOperations(storage)).toEqual([]);
    const proofs = await Effect.runPromise(storage.proofs.all);
    expect(proofs.every((proof) => proof.state === "available")).toBe(true);
    expect(
      harness.events.some(
        (event) =>
          event._tag === "OperationSucceeded" &&
          event.name === "autoswap.estimate",
      ),
    ).toBe(true);
  });

  it("sweeps the most whose total fits the balance, quoting again after an overshoot", async () => {
    const storage = freshStorage();
    // 100 sat in three proofs at 1000 ppk: a cost of 4 sat reserve plus
    // 3 sat input fees on top of the amount.
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, { inputFeePpk: 1000 }, melt);

    const exit = await harness.run(
      Effect.flatMap(Autoswap, (autoswap) => autoswap.estimate(draft)),
    );

    assert(Exit.isSuccess(exit));
    // 100 costs 107, 7 over the balance; 93 costs exactly 100, and 96 and
    // 94 between them cost too much.
    expect(harness.quotedAmounts).toEqual([100, 93, 96, 94]);
    expect(exit.value).toMatchObject({
      amount: 93,
      lightningFeeReserve: 4,
      inputFee: 3,
      totalFromSource: 100,
    });
    expect(melt.invoices).toEqual([]);
    expect(await claimOperations(storage)).toEqual([]);
  });

  it("fails a sweep the fees eat whole", async () => {
    const storage = freshStorage();
    // Two 4 sat proofs at 3000 ppk: 8 sat, 6 of it fees to spend both.
    await Effect.runPromise(
      seedProofs(sourceMint, [proof(4, "src-a"), proof(4, "src-b")]).pipe(
        Effect.provide(Layer.succeed(ProofStore, storage.proofs)),
      ),
    );
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, { inputFeePpk: 3000 }, melt);

    const exit = await harness.run(
      Effect.result(
        Effect.flatMap(Autoswap, (autoswap) => autoswap.estimate(draft)),
      ),
    );

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure).toMatchObject({
      _tag: "InsufficientFunds",
      available: 8,
    });
    expect(harness.quotedAmounts).toEqual([8]);
  });

  it("fails before quoting when the amount does not fit", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, {}, melt);

    const exit = await harness.run(Effect.result(estimateAmount(101)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("InsufficientFunds");
    expect(harness.quotedAmounts).toEqual([]);
    expect(melt.quotedInvoices).toEqual([]);
  });
});

describe("Autoswap.resumePendingClaims", () => {
  it("finishes an interrupted claim on a fresh runtime without minting twice", async () => {
    const storage = freshStorage();
    await seedSource(storage);

    // Run one: the melt pays, then the mint response is lost in transit.
    const first = makeHarness(
      storage,
      {
        states: ["PAID"],
        mintProofs: () => Promise.reject(new TypeError("Failed to fetch")),
      },
      makeMelt([paidReceipt]),
    );
    assert(Exit.isSuccess(await first.run(Effect.result(claimDraft))));
    expect(first.mintCounters).toEqual([1]);
    expect(await pendingClaims(storage)).toHaveLength(1);

    // Run two: nothing in memory, the same storage. The mint already issued
    // the quote, so the reserved slots restore instead of minting again.
    const second = makeHarness(
      storage,
      {
        states: ["ISSUED"],
        restore: () =>
          Promise.resolve({
            proofs: mintedProofs,
            lastCounterWithSignature: 2,
          }),
      },
      makeMelt([paidReceipt]),
    );
    const exit = await second.run(resume);

    assert(Exit.isSuccess(exit));
    expect(exit.value).toHaveLength(1);
    expect(exit.value[0]).toMatchObject({ status: "claimed", amount: 96 });
    expect(second.mintCounters).toEqual([]);
    expect(second.restoreCalls).toEqual([{ start: 1, count: 64 }]);

    expect(await targetProofs(storage)).toHaveLength(2);
    expect(await onlyClaim(storage)).toMatchObject({
      id: exit.value[0]?.operationId,
      status: "done",
    });

    // Run three: the operation is closed, so there is nothing left to claim.
    const third = makeHarness(storage, { states: ["ISSUED"] }, makeMelt([]));
    const again = await third.run(resume);
    assert(Exit.isSuccess(again));
    expect(again.value).toEqual([]);
    expect(await targetProofs(storage)).toHaveLength(2);
  });

  it("resolves to the stored proofs when they landed before the crash", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const done = await makeHarness(
      storage,
      { states: ["PAID"] },
      makeMelt([paidReceipt]),
    ).run(claimDraft);
    assert(Exit.isSuccess(done));

    // The proofs were written but the operation never closed — the one
    // window the claim leaves open. Resuming must find the stored proofs.
    await Effect.runPromise(
      storage.operations.update(done.value.operationId, { status: "pending" }),
    );

    const resuming = makeHarness(
      storage,
      {
        states: ["ISSUED"],
        restore: () =>
          Promise.resolve({
            proofs: mintedProofs,
            lastCounterWithSignature: 2,
          }),
      },
      makeMelt([]),
    );
    const exit = await resuming.run(resume);

    assert(Exit.isSuccess(exit));
    expect(exit.value[0]).toMatchObject({
      status: "claimed",
      operationId: done.value.operationId,
    });
    expect(resuming.mintCounters).toEqual([]);
    expect(await targetProofs(storage)).toHaveLength(2);
    expect((await onlyClaim(storage)).status).toBe("done");
  });

  it("keeps an unpaid quote for the next pass", async () => {
    const storage = freshStorage();
    await writePendingClaim(storage, null);

    const harness = makeHarness(storage, { states: ["UNPAID"] }, makeMelt([]));
    const exit = await harness.run(resume);

    assert(Exit.isSuccess(exit));
    expect(exit.value[0]?.status).toBe("not-claimable-yet");
    expect(harness.mintCounters).toEqual([]);
    expect(await pendingClaims(storage)).toHaveLength(1);
  });

  it("keeps a fresh operation even when the mint rejects the quote check", async () => {
    const storage = freshStorage();
    await writePendingClaim(storage, 1);

    const harness = makeHarness(
      storage,
      {
        check: () =>
          Promise.reject(new MintOperationError(20001, "quote not found")),
      },
      makeMelt([]),
    );
    const exit = await harness.run(resume);

    assert(Exit.isSuccess(exit));
    expect(exit.value[0]?.status).toBe("not-claimable-yet");
    // The mint refusing to answer says nothing about proofs it may have
    // signed; only the claim's own rejection may retire the operation early.
    expect(await pendingClaims(storage)).toHaveLength(1);
    expect(harness.mintCounters).toEqual([]);
  });

  it("keeps a claim past its deadline while the mint is unreachable", async () => {
    const storage = freshStorage();
    const dayOld = Math.floor(Date.now() / 1000) - 25 * 3600;
    await writePendingClaim(storage, 1, dayOld);

    const harness = makeHarness(
      storage,
      { check: () => Promise.reject(new TypeError("Failed to fetch")) },
      makeMelt([]),
    );
    const exit = await harness.run(resume);

    assert(Exit.isSuccess(exit));
    expect(exit.value[0]?.status).toBe("not-claimable-yet");
    // No answer from the mint says nothing about the quote; only a
    // mint-confirmed UNPAID may retire an operation on the local clock.
    expect(await pendingClaims(storage)).toHaveLength(1);
  });

  it("retires an unpaid claim once it outlives its deadline", async () => {
    const storage = freshStorage();
    const dayOld = Math.floor(Date.now() / 1000) - 25 * 3600;
    await writePendingClaim(storage, null, dayOld);

    const harness = makeHarness(storage, { states: ["UNPAID"] }, makeMelt([]));
    const exit = await harness.run(resume);

    assert(Exit.isSuccess(exit));
    // The melt that should have paid this invoice never happened.
    expect(exit.value[0]?.status).toBe("dropped");
    expect((await onlyClaim(storage)).status).toBe("failed");
  });

  it("keeps a fresh claim through a rejection, drops it past the deadline", async () => {
    const rejecting = (storage: Storage) =>
      makeHarness(
        storage,
        {
          states: ["PAID"],
          mintProofs: () =>
            Promise.reject(
              new MintOperationError(20002, "quote already issued"),
            ),
        },
        makeMelt([]),
      );

    // A rejection may be transient (a 4xx classifies the same way), so a
    // fresh operation survives it for the next pass.
    const fresh = freshStorage();
    await writePendingClaim(fresh, 1);
    const kept = await rejecting(fresh).run(resume);
    assert(Exit.isSuccess(kept));
    expect(kept.value[0]?.status).toBe("not-claimable-yet");
    expect(await pendingClaims(fresh)).toHaveLength(1);

    // After a day of the mint rejecting the claim, deterministic recovery is
    // exhausted; retrying forever would only repeat the same rejection.
    const aged = freshStorage();
    const dayOld = Math.floor(Date.now() / 1000) - 25 * 3600;
    await writePendingClaim(aged, 1, dayOld);
    const exit = await rejecting(aged).run(resume);
    assert(Exit.isSuccess(exit));
    expect(exit.value[0]).toMatchObject({ status: "dropped", amount: null });
    expect((await onlyClaim(aged)).status).toBe("failed");
  });

  it("carries a legacy key-value record over into an autoswap operation", async () => {
    const storage = freshStorage();
    const legacyKey =
      LEGACY_PENDING_CLAIM_KEY_PREFIX +
      [targetMint, targetQuoteId].map(encodeURIComponent).join(".");
    // Written by a claim that reserved slot 1 and lost the mint's response;
    // the legacy shape carried no expiry.
    await Effect.runPromise(
      storage.kv.set(
        legacyKey,
        JSON.stringify({
          quoteId: targetQuoteId,
          mint: targetMint,
          unit: "sat",
          keysetId: KEYSET_HEX,
          amount: 96,
          invoice,
          sourceMint,
          createdAt: Math.floor(Date.now() / 1000),
          mintCounter: 1,
        }),
      ),
    );

    const harness = makeHarness(
      storage,
      {
        states: ["ISSUED"],
        restore: () =>
          Promise.resolve({
            proofs: mintedProofs,
            lastCounterWithSignature: 2,
          }),
      },
      makeMelt([]),
    );
    const exit = await harness.run(resume);

    assert(Exit.isSuccess(exit));
    expect(exit.value[0]).toMatchObject({
      status: "claimed",
      targetMint,
      quoteId: targetQuoteId,
      amount: 96,
    });
    // The carried-over slot is reclaimed, never minted again.
    expect(harness.mintCounters).toEqual([]);
    expect(harness.restoreCalls).toEqual([{ start: 1, count: 64 }]);
    expect(await targetProofs(storage)).toHaveLength(2);
    expect(await onlyClaim(storage)).toMatchObject({
      id: exit.value[0]?.operationId,
      kind: "autoswap",
      status: "done",
      mint: targetMint,
      sourceMint,
      quoteId: targetQuoteId,
      amount: 96,
      counter: 1,
      expiresAt: null,
    });
    expect(
      await Effect.runPromise(
        storage.kv.listKeys(LEGACY_PENDING_CLAIM_KEY_PREFIX),
      ),
    ).toEqual([]);
  });
});

describe("Autoswap claims in flight", () => {
  /** A target mint whose quote reads PAID until minted, then ISSUED. */
  const issuingMint = () => {
    const minted: number[] = [];
    const args: FakeWalletArgs = {
      check: () =>
        Promise.resolve(
          mintQuoteResponse(minted.length === 0 ? "PAID" : "ISSUED"),
        ),
      mintProofs: (counter) => {
        minted.push(counter);
        return Promise.resolve(mintedProofs);
      },
    };
    return { args, minted };
  };

  it("claims a pending record once however many resume passes overlap", async () => {
    const storage = freshStorage();
    // Past its deadline, so a pass that lost the race would retire it failed.
    await writePendingClaim(
      storage,
      null,
      Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60,
    );
    const mint = issuingMint();
    const { run } = makeHarness(storage, mint.args, makeMelt([]));

    const exit = await run(
      Effect.all([resume, resume, resume], { concurrency: "unbounded" }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.flat().map((result) => result.status)).toEqual([
      "claimed",
    ]);
    expect(mint.minted).toHaveLength(1);
    expect(await onlyClaim(storage)).toMatchObject({ status: "done" });
  });

  it("leaves the claim a running swap is paying to that swap", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const gate = Effect.runSync(Deferred.make<void>());
    const mint = issuingMint();
    const { run } = makeHarness(
      storage,
      mint.args,
      makeMelt([() => Effect.andThen(Deferred.await(gate), paidReceipt())]),
    );

    const exit = await run(
      Effect.gen(function* () {
        const swapping = yield* Effect.forkChild(claimDraft);
        while (
          (yield* Effect.promise(() => pendingClaims(storage))).length === 0
        )
          yield* Effect.yieldNow;
        const resumed = yield* resume;
        yield* Deferred.succeed(gate, undefined);
        const receipt = yield* Fiber.join(swapping);
        return { resumed, receipt };
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.resumed).toEqual([]);
    expect(exit.value.receipt.movedAmount).toBe(96);
    expect(mint.minted).toHaveLength(1);
    expect(await onlyClaim(storage)).toMatchObject({ status: "done" });
  });

  it("lets a later pass claim a record an earlier pass is done with while it waits on another", async () => {
    const storage = freshStorage();
    await writePendingClaim(storage, null, undefined, "quote-a");
    await writePendingClaim(storage, null, undefined, "quote-b");
    const states = new Map<string, "UNPAID" | "PAID" | "ISSUED">();
    const minted: number[] = [];
    const quoteB = Effect.runSync(Deferred.make<void>());
    const checksOfB = { waiting: 0 };
    const { run } = makeHarness(
      storage,
      {
        check: async (quote) => {
          if (quote === "quote-b") {
            checksOfB.waiting += 1;
            await Effect.runPromise(Deferred.await(quoteB));
          }
          return mintQuoteResponse(states.get(quote) ?? "UNPAID", quote);
        },
        mintProofs: (counter) => {
          minted.push(counter);
          states.set("quote-a", "ISSUED");
          return Promise.resolve(mintedProofs);
        },
      },
      makeMelt([]),
    );

    const exit = await run(
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(resume);
        while (checksOfB.waiting === 0) yield* Effect.yieldNow;
        states.set("quote-a", "PAID");
        const second = yield* resume;
        yield* Deferred.succeed(quoteB, undefined);
        return { first: yield* Fiber.join(first), second };
      }),
    );

    assert(Exit.isSuccess(exit));
    const outcomes = (
      results: ReadonlyArray<{ quoteId: string; status: string }>,
    ) => results.map(({ quoteId, status }) => [quoteId, status]);
    expect(outcomes(exit.value.first)).toEqual([
      ["quote-a", "not-claimable-yet"],
      ["quote-b", "not-claimable-yet"],
    ]);
    expect(outcomes(exit.value.second)).toEqual([["quote-a", "claimed"]]);
    expect(minted).toHaveLength(1);
    const statuses = (await claimOperations(storage)).map(
      ({ quoteId, status }) => [quoteId, status],
    );
    expect(statuses).toEqual([
      ["quote-a", "done"],
      ["quote-b", "pending"],
    ]);
  });
});
