import type { MintQuoteBolt11Response } from "@cashu/cashu-ts";
import { Amount as CashuAmount, Keyset } from "@cashu/cashu-ts";
import { Effect, Exit, Layer } from "effect";
import { MaxTotalExceeded } from "../domain/errors";
import type { InsufficientFunds } from "../domain/errors";
import {
  Amount,
  MintUrl,
  NonNegativeAmount,
  QuoteId,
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

// The exact rules: a claim carrying `maxFromSource`, an estimate asked to be
// exact. `Autoswap.test.ts` covers the default rules.

const sourceMint = MintUrl.make("https://source.example");
const targetMint = MintUrl.make("https://target.example");

const invoice = "lnbc1pexampleinvoice";

/** 100 sat sitting at the source mint. */
const sourceProofs = [
  proof(64, "src-a"),
  proof(32, "src-b"),
  proof(4, "src-c"),
];

const mintQuoteResponse = (
  state: "UNPAID" | "PAID" | "ISSUED",
  quote: string,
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
  /** Input fee of the bound keyset at both mints; none published when unset. */
  readonly inputFeePpk?: number;
  /** Told the amount of every mint quote, as the invoice it issues asks for it. */
  readonly onMintQuote: (amount: number) => void;
}

const makeWallets = (args: FakeWalletArgs) => {
  const quotedAmounts: number[] = [];
  let checks = 0;
  const wallet = (): LoadedWallet =>
    fakeWallet({
      keysetId: KEYSET_HEX,
      keyChain: fakeKeyChain(
        args.inputFeePpk === undefined
          ? []
          : [new Keyset(KEYSET_HEX, "sat", true, args.inputFeePpk)],
      ),
      checkProofsStates: answerProofStates(),
      // Every quote gets its own id, so each sizing attempt is its own
      // operation: target-quote-1, target-quote-2, ...
      createMintQuoteBolt11: (amount) => {
        quotedAmounts.push(typeof amount === "number" ? amount : -1);
        args.onMintQuote(typeof amount === "number" ? amount : -1);
        return Promise.resolve(
          mintQuoteResponse("UNPAID", `target-quote-${quotedAmounts.length}`),
        );
      },
      checkMintQuoteBolt11: (quote) => {
        const states = args.states ?? ["PAID"];
        const state = states[Math.min(checks, states.length - 1)] ?? "PAID";
        checks += 1;
        return Promise.resolve(mintQuoteResponse(state, quote));
      },
      mintProofsBolt11: () =>
        Promise.resolve([proof(64, "tgt-a"), proof(32, "tgt-b")]),
    });
  return { wallet, quotedAmounts };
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

const makeHarness = (
  storage: Storage,
  walletArgs: Omit<FakeWalletArgs, "onMintQuote">,
  melt: ReturnType<typeof makeMelt>,
) => {
  const inspector = recordingInspector();
  const wallets = makeWallets({ ...walletArgs, onMintQuote: melt.onMintQuote });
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
  return { run, ...wallets };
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

const onlyClaim = async (storage: Storage): Promise<StoredOperation> => {
  const operations = await claimOperations(storage);
  expect(operations).toHaveLength(1);
  const [only] = operations;
  assert(only !== undefined);
  return only;
};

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
const estimateExactly = (amount?: number) =>
  Effect.flatMap(Autoswap, (autoswap) =>
    autoswap.estimate(
      new AutoswapDraft({
        sourceMint,
        targetMint,
        ...(amount === undefined ? {} : { amount: Amount.make(amount) }),
      }),
      { exact: true },
    ),
  );

describe("Autoswap.claim within maxFromSource", () => {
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

describe("Autoswap.estimate, exact", () => {
  it("fails before quoting when the amount does not fit", async () => {
    const storage = freshStorage();
    await seedSource(storage);
    const melt = makeMelt([paidReceipt]);
    const harness = makeHarness(storage, {}, melt);

    const exit = await harness.run(Effect.result(estimateExactly(101)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("InsufficientFunds");
    expect(harness.quotedAmounts).toEqual([]);
    expect(melt.quotedInvoices).toEqual([]);
  });
});
