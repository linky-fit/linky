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

/** An inactive keyset the source still holds proofs of. */
const OLD_KEYSET_HEX = "00ffee0011223344";

interface FeeSchedule {
  /** Input fee of the active keyset both mints sign with. */
  readonly ppk: number;
  /** Input fee of `OLD_KEYSET_HEX` at the source. */
  readonly oldPpk?: number;
}

/** By default both mints charge 200 ppk per input: 1 sat for up to five proofs. */
const DEFAULT_SCHEDULE: FeeSchedule = { ppk: 200 };

const activeKeyset = (ppk: number) => {
  const published = new Keyset(KEYSET_HEX, "sat", true, ppk);
  const keys: Record<number, string> = {};
  for (let amount = 1; amount <= 4096; amount *= 2) {
    keys[amount] = "02" + "ab".repeat(32);
  }
  published.keys = keys;
  return published;
};

const split = (amount: number): number[] =>
  amount === 0
    ? []
    : splitAmount(amount, activeKeyset(0).keys).map((part) => part.toNumber());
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
const makeMints = (schedule: FeeSchedule) => {
  const ppkOf = (id: string) =>
    id === OLD_KEYSET_HEX ? (schedule.oldPpk ?? 0) : schedule.ppk;
  const feeOf = (inputs: ReadonlyArray<{ readonly id: string }>) =>
    Math.ceil(inputs.reduce((sum, input) => sum + ppkOf(input.id), 0) / 1000);
  const outputFeeOf = (outputs: number) =>
    feeOf(Array.from({ length: outputs }, () => ({ id: KEYSET_HEX })));
  const keysets = [
    activeKeyset(schedule.ppk),
    new Keyset(OLD_KEYSET_HEX, "sat", false, schedule.oldPpk ?? 0),
  ];
  /** cashu-ts's own selection, which reads only each keyset's fee. */
  const selectionChain = KeyChain.fromCache(
    sourceMint,
    "sat",
    KeyChain.mintToCacheDTO(
      sourceMint,
      keysets.map((keyset) => ({
        id: keyset.id,
        unit: "sat",
        active: keyset.isActive,
        input_fee_ppk: keyset.fee,
      })),
      [],
    ),
  );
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
    let fee = outputFeeOf(split(amount).length);
    while (outputFeeOf(split(amount).length + split(fee).length) > fee)
      fee += 1;
    return [...split(amount), ...split(fee)];
  };

  const swaps = new WeakMap<
    SwapPreview,
    { send: number[]; keep: number[]; unselected: ProofLike[] }
  >();
  const source: LoadedWallet = fakeWallet({
    keysetId: KEYSET_HEX,
    keyChain: fakeKeyChain(keysets),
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
      const change = sum(inputs) - total - feeOf(inputs);
      if (inputs.length === 0 || change < 0)
        return Promise.reject(new Error("Not enough funds available to send"));
      const preview: SwapPreview = {
        amount: CashuAmount.from(total),
        fees: CashuAmount.from(feeOf(inputs)),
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
        quote.amount.toNumber() + quote.fee_reserve.toNumber() + feeOf(inputs);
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
    keyChain: fakeKeyChain([activeKeyset(schedule.ppk)]),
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

/** A proof of the old keyset, which charges `FeeSchedule.oldPpk`. */
const old = (amount: number) => ({ amount, keyset: OLD_KEYSET_HEX });

/** A source holding `amounts`, and the two mints over it. */
const setUp = async (
  amounts: ReadonlyArray<number | ReturnType<typeof old>>,
  schedule: FeeSchedule = DEFAULT_SCHEDULE,
) => {
  const storage = freshStorage();
  await Effect.runPromise(
    seedProofs(
      sourceMint,
      amounts.map((entry, index) =>
        typeof entry === "number"
          ? proof(entry, `seed-${index}`)
          : { ...proof(entry.amount, `seed-${index}`), id: entry.keyset },
      ),
    ).pipe(Effect.provide(Layer.succeed(ProofStore, storage.proofs))),
  );
  const mints = makeMints(schedule);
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
      autoswap.estimate(draftOf({ amount }), { exact: true }),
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

  it("prices only the proofs the selection can pick, so a move a fee-free proof covers stays affordable", async () => {
    // A fee-free 64 and an old-keyset 1 that costs 10 sat to spend.
    const setup = await setUp([64, old(1)], { ppk: 0, oldPpk: 10_000 });
    setup.mints.fees.reserveOf = () => 2;

    const { estimate, debited, arrived } = await estimateAndMove(setup, 56);

    expect(estimate).toMatchObject({
      amount: 56,
      lightningFeeReserve: 2,
      inputFee: 0,
      totalFromSource: 58,
    });
    expect(debited).toBe(58);
    expect(arrived).toBe(56);
  });

  /** Twenty fee-free 1 sat proofs of an old keyset, a current keyset charging 1 sat per input. */
  const oldOnes = async () => {
    const setup = await setUp(
      Array.from({ length: 20 }, () => old(1)),
      { ppk: 1000, oldPpk: 0 },
    );
    setup.mints.fees.reserveOf = () => 2;
    return setup;
  };

  it("moves the sized amount its estimate prices over fee-free proofs of an old keyset", async () => {
    const setup = await oldOnes();

    const { estimate, debited, arrived } = await estimateAndMove(setup, 14);

    expect(estimate).toMatchObject({ amount: 14, totalFromSource: 18 });
    expect(debited).toBe(18);
    expect(arrived).toBe(14);
  });

  it("moves the whole balance an offer confirms when the estimate prices a part of it as affordable", async () => {
    // The offer for a 23 sat payment with 10 sat at the target sweeps all 20.
    const setup = await oldOnes();

    const moved = await setup.run(
      Effect.flatMap(Autoswap, (autoswap) =>
        autoswap.claim(draftOf({ maxFromSource: 20 })),
      ),
    );

    assert(Exit.isSuccess(moved));
    expect(moved.value.movedAmount).toBe(14);
    expect(10 + moved.value.movedAmount).toBeGreaterThanOrEqual(23);
    expect(await balanceAt(setup.storage, sourceMint)).toBe(2);
  });

  it("estimates a wallet of fee-free proofs as the amount plus the reserve", async () => {
    const setup = await setUp([64, 32, 4], { ppk: 0 });
    const estimateOf = (amount?: number) =>
      setup.run(
        Effect.flatMap(Autoswap, (autoswap) =>
          autoswap.estimate(draftOf({ amount }), { exact: true }),
        ),
      );

    const sized = await estimateOf(50);
    const sweep = await estimateOf();

    assert(Exit.isSuccess(sized) && Exit.isSuccess(sweep));
    expect(sized.value).toMatchObject({ inputFee: 0, totalFromSource: 52 });
    expect(sweep.value).toMatchObject({ amount: 98, totalFromSource: 100 });
  });

  it("never debits more than the estimate's total over proofs of keysets with different fees", async () => {
    for (const amount of [5, 37, 120, 333, 401]) {
      for (let run = 0; run < 5; run += 1) {
        const setup = await setUp(
          [old(256), 128, old(64), 32, 16, old(8), 4, 2, old(1), 1],
          { ppk: 200, oldPpk: 1500 },
        );

        const { estimate, debited, arrived } = await estimateAndMove(
          setup,
          amount,
        );

        expect(debited).toBeLessThanOrEqual(estimate.totalFromSource);
        expect(arrived).toBe(amount);
      }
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

  it("sweeps 100 of 101 sat when the reserve is a sat per started hundred", async () => {
    const setup = await setUp([64, 32, 4, 1], { ppk: 0 });
    setup.mints.fees.reserveOf = (amount) => Math.ceil(amount / 100);

    const { estimate, debited, arrived } = await estimateAndMove(setup);

    expect(estimate).toMatchObject({ amount: 100, totalFromSource: 101 });
    expect(debited).toBe(101);
    expect(arrived).toBe(100);
  });

  it("sweeps the largest amount that fits, one sat more does not", async () => {
    const balances = [
      [64, 32, 4, 1],
      [512],
      [1000, 400, 81],
      [256, 128, 64, 32, 16, 8, 4, 2, 1, 1],
    ];
    const schedules: ReadonlyArray<FeeSchedule> = [
      { ppk: 0 },
      { ppk: 200 },
      { ppk: 1000 },
    ];
    const reserves = [
      (amount: number) => Math.ceil(amount / 100),
      (amount: number) => Math.max(2, Math.ceil(amount / 50)),
    ];
    for (const balance of balances) {
      for (const schedule of schedules) {
        for (const reserveOf of reserves) {
          const setup = await setUp(balance, schedule);
          setup.mints.fees.reserveOf = reserveOf;
          const worthSpending = balance
            .filter((amount) => amount > schedule.ppk / 1000)
            .reduce((total, amount) => total + amount, 0);
          const estimateOf = (amount?: number) =>
            setup.run(
              Effect.flatMap(Autoswap, (autoswap) =>
                autoswap.estimate(draftOf({ amount }), { exact: true }),
              ),
            );

          const sweep = await estimateOf();
          assert(Exit.isSuccess(sweep));
          const oneMore = await estimateOf(sweep.value.amount + 1);

          expect(sweep.value.totalFromSource).toBeLessThanOrEqual(
            worthSpending,
          );
          if (Exit.isSuccess(oneMore)) {
            expect(oneMore.value.totalFromSource).toBeGreaterThan(
              worthSpending,
            );
          }
          const { debited, arrived } = await estimateAndMove(setup);
          expect(debited).toBeLessThanOrEqual(sweep.value.totalFromSource);
          expect(arrived).toBe(sweep.value.amount);
        }
      }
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
        autoswap.estimate(draftOf({ amount: 300 }), { exact: true }),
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

describe("Autoswap without maxFromSource", () => {
  it("sweeps from the balance less the input-fee allowance, whatever the proofs' own fees", async () => {
    // Twenty fee-free 2 sat proofs of an old keyset; the active keyset
    // charges 1 sat per input, so the allowance is 20 sat.
    const setup = await setUp(
      Array.from({ length: 20 }, () => old(2)),
      { ppk: 1000, oldPpk: 0 },
    );
    setup.mints.fees.reserveOf = () => 2;

    const moved = await setup.run(
      Effect.flatMap(Autoswap, (autoswap) => autoswap.claim(draftOf({}))),
    );

    assert(Exit.isSuccess(moved));
    expect(moved.value.movedAmount).toBe(20);
    expect(setup.mints.requests).toEqual([
      "target mint quote",
      "source melt quote",
      "source swap",
      "source melt",
      "target mint",
    ]);
    expect(await balanceAt(setup.storage, targetMint)).toBe(20);
  });
});
