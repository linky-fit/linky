import type {
  MeltQuoteBolt11Response,
  MintQuoteBolt11Response,
  Proof as CashuProof,
  ProofLike,
  SwapPreview,
} from "@cashu/cashu-ts";
import {
  Amount as CashuAmount,
  KeyChain,
  Keyset,
  MintOperationError,
  selectProofsRGLI,
  splitAmount,
} from "@cashu/cashu-ts";
import { Effect, Exit, Layer } from "effect";
import { Amount, Bip39Seed, MintUrl } from "../domain/primitives";
import { Melt } from "../melt/Melt";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { CashuSeed } from "../ports/CashuSeed";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import {
  answerProofStates,
  fakeKeyChain,
  fakeWallet,
  KEYSET_HEX,
  plannedOutput,
  proof,
} from "../testing/fakeWallet";
import { recordingInspector } from "../testing/inspector";
import { seedProofs } from "../testing/inventory";
import { freshStorage } from "../testing/storage";
import type { Storage } from "../testing/storage";
import { Autoswap } from "./Autoswap";
import { AutoswapDraft } from "./domain";

const sourceMint = MintUrl.make("https://source.example");
const targetMint = MintUrl.make("https://target.example");

/** Both mints charge 200 ppk per input: 1 sat for up to five proofs. */
const INPUT_FEE_PPK = 200;
const feeOf = (inputs: number) => Math.ceil((INPUT_FEE_PPK * inputs) / 1000);

const keyset = (() => {
  const published = new Keyset(KEYSET_HEX, "sat", true, INPUT_FEE_PPK);
  const keys: Record<number, string> = {};
  for (let amount = 1; amount <= 4096; amount *= 2) {
    keys[amount] = "02" + "ab".repeat(32);
  }
  published.keys = keys;
  return published;
})();

/** cashu-ts's own selection, which reads only each keyset's fee. */
const selectionChain = KeyChain.fromCache(
  sourceMint,
  "sat",
  KeyChain.mintToCacheDTO(
    sourceMint,
    [
      {
        id: KEYSET_HEX,
        unit: "sat",
        active: true,
        input_fee_ppk: INPUT_FEE_PPK,
      },
    ],
    [],
  ),
);

const split = (amount: number): number[] =>
  amount === 0
    ? []
    : splitAmount(amount, keyset.keys).map((part) => part.toNumber());
const sum = (proofs: ReadonlyArray<ProofLike>) =>
  proofs.reduce(
    (total, entry) => total + CashuAmount.from(entry.amount).toNumber(),
    0,
  );

/**
 * Two mints that settle invoices between each other, charging NUT-02 input
 * fees on every swap and melt the way a Nutshell mint does, and a Lightning
 * fee of the whole reserve, so a move takes the most it can.
 */
const makeMints = () => {
  let issued = 0;
  const fresh = (amounts: ReadonlyArray<number>): CashuProof[] =>
    amounts.map((amount) => proof(amount, `fresh-${(issued += 1)}`));
  const invoices = new Map<
    string,
    {
      readonly amount: number;
      readonly quote: string;
      state: "UNPAID" | "PAID" | "ISSUED";
    }
  >();
  const meltQuotes = new Map<string, MeltQuoteBolt11Response>();
  const requests: string[] = [];
  const fees = {
    /** Lightning fee reserve the source quotes for an invoice of `amount`. */
    reserveOf: (amount: number) => Math.max(2, Math.ceil(amount / 100)),
  };

  const mintQuoteResponse = (invoice: string): MintQuoteBolt11Response => {
    const entry = invoices.get(invoice);
    assert(entry !== undefined);
    return {
      quote: entry.quote,
      request: invoice,
      unit: "sat",
      amount: CashuAmount.from(entry.amount),
      state: entry.state,
      expiry: null,
    };
  };
  const invoiceOfQuote = (quote: string) =>
    [...invoices].find(([, entry]) => entry.quote === quote)?.[0] ?? "";

  /**
   * The send outputs of cashu-ts `includeFees`: the amount's split plus the
   * split of a fee that covers spending all of them.
   */
  const feeInclusiveOutputs = (amount: number) => {
    let fee = feeOf(split(amount).length);
    while (feeOf(split(amount).length + split(fee).length) > fee) fee += 1;
    return [...split(amount), ...split(fee)];
  };

  const swaps = new WeakMap<
    SwapPreview,
    { send: number[]; keep: number[]; unselected: ProofLike[] }
  >();
  const source: LoadedWallet = fakeWallet({
    keysetId: KEYSET_HEX,
    keyChain: fakeKeyChain([keyset]),
    checkProofsStates: answerProofStates(),
    selectProofsToSend: (proofs, amount, includeFees) =>
      selectProofsRGLI(proofs, amount, selectionChain, includeFees),
    prepareSwapToSend: (amount, proofs, config) => {
      const send =
        config?.includeFees === true
          ? feeInclusiveOutputs(CashuAmount.from(amount).toNumber())
          : split(CashuAmount.from(amount).toNumber());
      const total = send.reduce((outputs, output) => outputs + output, 0);
      const { send: inputs, keep: unselected } = selectProofsRGLI(
        proofs,
        total,
        selectionChain,
        true,
      );
      const change = sum(inputs) - total - feeOf(inputs.length);
      if (inputs.length === 0 || change < 0)
        return Promise.reject(new Error("Not enough funds available to send"));
      const preview: SwapPreview = {
        amount: CashuAmount.from(total),
        fees: CashuAmount.from(feeOf(inputs.length)),
        keysetId: KEYSET_HEX,
        inputs,
        sendOutputs: send.map(plannedOutput),
        keepOutputs: split(change).map(plannedOutput),
      };
      swaps.set(preview, {
        send,
        keep: split(change),
        unselected,
      });
      return Promise.resolve(preview);
    },
    completeSwap: (preview) => {
      const planned = swaps.get(preview);
      assert(planned !== undefined);
      requests.push("source swap");
      return Promise.resolve({
        send: fresh(planned.send),
        keep: [
          ...fresh(planned.keep),
          ...planned.unselected.map((entry) =>
            proof(CashuAmount.from(entry.amount).toNumber(), entry.secret),
          ),
        ],
      });
    },
    createMeltQuoteBolt11: (invoice) => {
      requests.push("source melt quote");
      const entry = invoices.get(invoice);
      assert(entry !== undefined);
      const quote: MeltQuoteBolt11Response = {
        quote: `melt-${meltQuotes.size + 1}`,
        amount: CashuAmount.from(entry.amount),
        unit: "sat",
        state: "UNPAID",
        expiry: Math.floor(Date.now() / 1000) + 600,
        request: invoice,
        fee_reserve: CashuAmount.from(fees.reserveOf(entry.amount)),
        payment_preimage: null,
      };
      meltQuotes.set(quote.quote, quote);
      return Promise.resolve(quote);
    },
    checkMeltQuoteBolt11: (quote) => {
      const stored = meltQuotes.get(
        typeof quote === "string" ? quote : quote.quote,
      );
      assert(stored !== undefined);
      return Promise.resolve(stored);
    },
    meltProofsBolt11: (quote, inputs) => {
      requests.push("source melt");
      const owed =
        quote.amount.toNumber() +
        quote.fee_reserve.toNumber() +
        feeOf(inputs.length);
      if (sum(inputs) < owed)
        return Promise.reject(
          new MintOperationError(11000, "inputs below amount plus fees"),
        );
      const entry = invoices.get(quote.request);
      assert(entry !== undefined);
      entry.state = "PAID";
      const paid = { ...quote, state: "PAID" as const, payment_preimage: "00" };
      meltQuotes.set(quote.quote, paid);
      return Promise.resolve({
        quote: paid,
        change: fresh(split(sum(inputs) - owed)),
        outputData: [],
      });
    },
  });

  const target: LoadedWallet = fakeWallet({
    keysetId: KEYSET_HEX,
    keyChain: fakeKeyChain([keyset]),
    checkProofsStates: answerProofStates(),
    createMintQuoteBolt11: (amount) => {
      requests.push("target mint quote");
      const invoice = `lnbc-${invoices.size + 1}`;
      invoices.set(invoice, {
        amount: CashuAmount.from(amount).toNumber(),
        quote: `mint-${invoices.size + 1}`,
        state: "UNPAID",
      });
      return Promise.resolve(mintQuoteResponse(invoice));
    },
    checkMintQuoteBolt11: (quote) =>
      Promise.resolve(mintQuoteResponse(invoiceOfQuote(quote))),
    mintProofsBolt11: (amount, quote) => {
      requests.push("target mint");
      const entry = invoices.get(invoiceOfQuote(quote));
      assert(entry !== undefined && entry.state === "PAID");
      entry.state = "ISSUED";
      return Promise.resolve(fresh(split(CashuAmount.from(amount).toNumber())));
    },
  });

  return {
    fees,
    requests,
    wallets: { [sourceMint]: source, [targetMint]: target },
  };
};

const makeHarness = (storage: Storage, mints: ReturnType<typeof makeMints>) => {
  const layer = Autoswap.layerWithoutDependencies.pipe(
    Layer.provideMerge(Melt.layerWithoutDependencies),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            get: (mint) => {
              const wallet = mints.wallets[mint];
              return wallet === undefined
                ? Effect.die(`unknown mint ${mint}`)
                : Effect.succeed(wallet);
            },
          }),
        ),
        Layer.succeed(KeyValueStore, storage.kv),
        Layer.succeed(ProofStore, storage.proofs),
        Layer.succeed(OperationStore, storage.operations),
        CashuSeed.fromBytes(Bip39Seed.make(new Uint8Array(64))),
        recordingInspector().layer,
      ),
    ),
  );
  return <A, E>(program: Effect.Effect<A, E, Autoswap>) =>
    Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
};

const balanceAt = (storage: Storage, mint: MintUrl) =>
  Effect.runPromise(storage.proofs.loadUnspent).then((proofs) =>
    proofs
      .filter((entry) => entry.mint === mint && entry.state === "available")
      .reduce((total, entry) => total + entry.amount, 0),
  );

/** A source holding `amounts`, and the two mints over it. */
const setUp = async (amounts: ReadonlyArray<number>) => {
  const storage = freshStorage();
  await Effect.runPromise(
    seedProofs(
      sourceMint,
      amounts.map((amount, index) => proof(amount, `seed-${index}`)),
    ).pipe(Effect.provide(Layer.succeed(ProofStore, storage.proofs))),
  );
  const mints = makeMints();
  return { storage, mints, run: makeHarness(storage, mints) };
};

const draftOf = (fields: {
  amount?: number | undefined;
  maxFromSource?: number;
}) =>
  new AutoswapDraft({
    sourceMint,
    targetMint,
    ...(fields.amount === undefined
      ? {}
      : { amount: Amount.make(fields.amount) }),
    ...(fields.maxFromSource === undefined
      ? {}
      : { maxFromSource: Amount.make(fields.maxFromSource) }),
  });

/** Prices a move, confirms it as the app does, and reads what it did. */
const estimateAndMove = async (
  setup: Awaited<ReturnType<typeof setUp>>,
  amount?: number,
) => {
  const estimated = await setup.run(
    Effect.flatMap(Autoswap, (autoswap) =>
      autoswap.estimate(draftOf({ amount })),
    ),
  );
  assert(Exit.isSuccess(estimated));
  const estimate = estimated.value;
  const before = await balanceAt(setup.storage, sourceMint);
  const moved = await setup.run(
    Effect.flatMap(Autoswap, (autoswap) =>
      autoswap.claim(
        draftOf({
          amount: estimate.amount,
          maxFromSource: estimate.totalFromSource,
        }),
      ),
    ),
  );
  assert(Exit.isSuccess(moved));
  return {
    estimate,
    debited: before - (await balanceAt(setup.storage, sourceMint)),
    arrived: await balanceAt(setup.storage, targetMint),
  };
};

describe("Autoswap between mints charging input fees", () => {
  it("debits exactly the estimate's total from one input", async () => {
    const setup = await setUp([512]);

    const { estimate, debited, arrived } = await estimateAndMove(setup, 300);

    // 300 + 3 reserve in six outputs, plus 2 for the fee of spending those
    // and the one that carries it: 305 in melt inputs, and 1 for the swap
    // that splits them off the single proof.
    expect(estimate).toMatchObject({
      amount: 300,
      lightningFeeReserve: 3,
      inputFee: 3,
      totalFromSource: 306,
    });
    expect(debited).toBe(306);
    expect(arrived).toBe(300);
  });

  it("debits exactly the estimate's total when the move spends several inputs", async () => {
    const setup = await setUp([256, 128, 64, 32, 16, 8, 4, 2, 1, 1]);

    const { estimate, debited, arrived } = await estimateAndMove(setup, 502);

    // 502 + 6 reserve + 2 melt input fee is 510, which only all ten
    // proofs cover once their own 2 sat swap fee is paid.
    expect(estimate.totalFromSource).toBe(512);
    expect(debited).toBe(512);
    expect(arrived).toBe(502);
  });

  it("never debits more than the estimate's total, whichever proofs the selection picks", async () => {
    for (const amount of [5, 37, 120, 333, 401, 470]) {
      const setup = await setUp([256, 128, 64, 32, 16, 8, 4, 2, 1, 1]);

      const { estimate, debited, arrived } = await estimateAndMove(
        setup,
        amount,
      );

      expect(debited).toBeLessThanOrEqual(estimate.totalFromSource);
      expect(arrived).toBe(amount);
    }
  });

  it("sweeps exactly the estimated arrival within the estimated total", async () => {
    for (const balance of [
      [512],
      [256, 128, 64, 32, 16, 8, 4, 2, 1, 1],
      [1000, 400, 81],
    ]) {
      const setup = await setUp(balance);

      const { estimate, debited, arrived } = await estimateAndMove(setup);

      const held = balance.reduce((total, amount) => total + amount, 0);
      expect(estimate.totalFromSource).toBeLessThanOrEqual(held);
      expect(debited).toBeLessThanOrEqual(estimate.totalFromSource);
      expect(arrived).toBe(estimate.amount);
    }
  });

  it("sweeps without an amount at most the confirmed part of a larger balance", async () => {
    // 600 held, 512 of it confirmed.
    const setup = await setUp([256, 128, 64, 64, 32, 16, 16, 8, 8, 4, 2, 1, 1]);

    const moved = await setup.run(
      Effect.flatMap(Autoswap, (autoswap) =>
        autoswap.claim(draftOf({ maxFromSource: 512 })),
      ),
    );

    assert(Exit.isSuccess(moved));
    expect(
      600 - (await balanceAt(setup.storage, sourceMint)),
    ).toBeLessThanOrEqual(512);
    expect(await balanceAt(setup.storage, targetMint)).toBe(
      moved.value.movedAmount,
    );
  });

  it("fails before writing anything when fresh fees exceed the confirmed total", async () => {
    const setup = await setUp([512]);
    const estimated = await setup.run(
      Effect.flatMap(Autoswap, (autoswap) =>
        autoswap.estimate(draftOf({ amount: 300 })),
      ),
    );
    assert(Exit.isSuccess(estimated));
    setup.mints.fees.reserveOf = () => 10;
    setup.mints.requests.length = 0;

    const moved = await setup.run(
      Effect.result(
        Effect.flatMap(Autoswap, (autoswap) =>
          autoswap.claim(
            draftOf({
              amount: 300,
              maxFromSource: estimated.value.totalFromSource,
            }),
          ),
        ),
      ),
    );

    assert(Exit.isSuccess(moved));
    assert(moved.value._tag === "Failure");
    expect(moved.value.failure._tag).toBe("InsufficientFunds");
    expect(setup.mints.requests).toEqual([
      "target mint quote",
      "source melt quote",
    ]);
    expect(await Effect.runPromise(setup.storage.operations.loadAll)).toEqual(
      [],
    );
    expect(await balanceAt(setup.storage, sourceMint)).toBe(512);
  });
});
