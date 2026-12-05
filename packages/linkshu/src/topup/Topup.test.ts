import type {
  MintProofsConfig,
  MintQuoteBolt11Response,
  Proof,
} from "@cashu/cashu-ts";
import type { GetInfoResponse } from "@cashu/cashu-ts";
import {
  Amount as CashuAmount,
  MintInfo as CashuMintInfo,
  MintOperationError,
} from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber, Layer, Scope } from "effect";
import { TestClock } from "effect/testing";
import {
  Amount,
  Bolt11Invoice,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  QuoteId,
  UnixSeconds,
} from "../domain/primitives";
import { deterministicCounterKey } from "../internal/counters";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import type { StoredOperation } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { runOnTestClock, settlePromises } from "../testing/clock";
import {
  answerProofStates,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import { recordingInspector } from "../testing/inspector";
import { proofsIn } from "../testing/inventory";
import { freshStorage } from "../testing/storage";
import type { Storage } from "../testing/storage";
import { PaidQuoteDraft, QuoteLockingKey, TopupDraft } from "./domain";
import type { TopupHandle } from "./domain";
import { topupRecords } from "./internal/topupRecords";
import { Topup } from "./Topup";

const mint = MintUrl.make("https://mint.example");
const sat = CurrencyUnit.make("sat");
const counterKey = deterministicCounterKey({
  mint,
  unit: sat,
  keysetId: KeysetId.make(KEYSET_HEX),
});

const invoice = "lnbc160n1pexampleinvoice";
const quoteId = "quote-1";

const LEGACY_PENDING_TOPUP_KEY_PREFIX = "linkshu.pendingTopup.";

const mintedProofs = [proof(8, "topup-a"), proof(8, "topup-b")];

const quoteResponse = (
  state: "UNPAID" | "PAID" | "ISSUED",
  expiry: number | null = null,
): MintQuoteBolt11Response => ({
  quote: quoteId,
  request: invoice,
  unit: "sat",
  amount: CashuAmount.from(16),
  state,
  expiry,
});

interface FakeWalletArgs {
  /** The quote `start` creates; defaults to a fresh unpaid one. */
  readonly created?: MintQuoteBolt11Response;
  /** What the mint advertises; by default the wallet has no info to read. */
  readonly mintInfo?: GetInfoResponse;
  /** One entry per `checkMintQuoteBolt11` call; the last one repeats. */
  readonly states: ReadonlyArray<MintQuoteBolt11Response>;
  /** Replaces the state sequence entirely when set. */
  readonly check?: () => Promise<MintQuoteBolt11Response>;
  readonly mintProofs?: (counter: number) => Promise<Proof[]>;
  readonly restore?: () => Promise<{
    proofs: Proof[];
    lastCounterWithSignature?: number;
  }>;
}

const makeWallet = (args: FakeWalletArgs) => {
  const mintCounters: number[] = [];
  const mintConfigs: Array<MintProofsConfig | undefined> = [];
  const restoreCalls: Array<{ start: number; count: number }> = [];
  const lockedTo: string[] = [];
  const { mintInfo } = args;
  let checks = 0;
  const wallet = fakeWallet({
    keysetId: KEYSET_HEX,
    checkProofsStates: answerProofStates(),
    ...(mintInfo === undefined
      ? {}
      : { getMintInfo: () => new CashuMintInfo(mintInfo) }),
    createMintQuoteBolt11: () =>
      Promise.resolve(args.created ?? quoteResponse("UNPAID")),
    createLockedMintQuote: (_amount, pubkey) => {
      lockedTo.push(pubkey);
      return Promise.resolve({
        ...(args.created ?? quoteResponse("UNPAID")),
        pubkey,
      });
    },
    checkMintQuoteBolt11: () => {
      if (args.check !== undefined) return args.check();
      const response =
        args.states[Math.min(checks, args.states.length - 1)] ??
        quoteResponse("UNPAID");
      checks += 1;
      return Promise.resolve(response);
    },
    mintProofsBolt11: (_amount, _quote, config, outputType) => {
      const counter =
        outputType?.type === "deterministic" ? outputType.counter : -1;
      mintCounters.push(counter);
      mintConfigs.push(config);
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
  return { wallet, mintCounters, mintConfigs, restoreCalls, lockedTo };
};

const mintInfoWithNut20 = (supported: boolean): GetInfoResponse => ({
  name: "Mint",
  pubkey: "02" + "ab".repeat(32),
  version: "Nutshell/0.16.0",
  contact: [],
  nuts: {
    "4": { methods: [], disabled: false },
    "5": { methods: [], disabled: false },
    "20": { supported },
  },
});

/** One runtime over the given storage — a second one models a restart. */
const makeHarness = (
  wallet: LoadedWallet,
  storage: Storage,
  getWallet: () => Effect.Effect<LoadedWallet> = () => Effect.succeed(wallet),
) => {
  const inspector = recordingInspector();
  const layer = Topup.layerWithoutDependencies.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            get: getWallet,
          }),
        ),
        Layer.succeed(KeyValueStore, storage.kv),
        Layer.succeed(ProofStore, storage.proofs),
        Layer.succeed(OperationStore, storage.operations),
        inspector.layer,
      ),
    ),
  );
  const run = <A, E>(program: Effect.Effect<A, E, Topup | Scope.Scope>) =>
    Effect.runPromiseExit(program.pipe(Effect.scoped, Effect.provide(layer)));
  return { run, events: inspector.events };
};

/** A mint advertising NUT-17 pushes for exactly the topup's method and unit. */
const websocketMintInfo = (
  commands: string[] = ["bolt11_mint_quote"],
): GetInfoResponse => ({
  name: "Websocket mint",
  pubkey: "02" + "ab".repeat(32),
  version: "Nutshell/0.16.0",
  contact: [],
  nuts: {
    "4": { methods: [], disabled: false },
    "5": { methods: [], disabled: false },
    "17": { supported: [{ method: "bolt11", unit: "sat", commands }] },
  },
});

const draft = new TopupDraft({ mint, amount: Amount.make(16) });

const storedProofs = (storage: Storage) =>
  Effect.runPromise(storage.proofs.all);

const topupOperations = (storage: Storage) =>
  Effect.runPromise(storage.operations.loadAll).then((operations) =>
    operations.filter((operation) => operation.kind === "topup"),
  );

const pendingTopups = (storage: Storage) =>
  topupOperations(storage).then((operations) =>
    operations.filter((operation) => operation.status === "pending"),
  );

const onlyTopup = async (storage: Storage): Promise<StoredOperation> => {
  const operations = await topupOperations(storage);
  expect(operations).toHaveLength(1);
  const [only] = operations;
  assert(only !== undefined);
  return only;
};

/** A pending `topup` operation written the way the flow writes its own. */
const writePendingTopup = (
  storage: Storage,
  record: {
    readonly counter: number | null;
    readonly expiresAt?: number | null;
    readonly createdAt?: number;
    readonly locked?: boolean;
    readonly quoteId?: string;
  },
) =>
  Effect.runPromise(
    topupRecords({
      kv: storage.kv,
      operationStore: storage.operations,
      inspector: recordingInspector().service,
    }).create({
      quoteId: QuoteId.make(record.quoteId ?? quoteId),
      mint,
      unit: sat,
      keysetId: KeysetId.make(KEYSET_HEX),
      amount: Amount.make(16),
      invoice: Bolt11Invoice.make(invoice),
      expiresAt:
        record.expiresAt === undefined || record.expiresAt === null
          ? null
          : UnixSeconds.make(record.expiresAt),
      createdAt: UnixSeconds.make(
        record.createdAt ?? Math.floor(Date.now() / 1000),
      ),
      counter: record.counter,
      locked: record.locked ?? false,
    }),
  );

const startAndAwait = Effect.gen(function* () {
  const topup = yield* Topup;
  const handle = yield* topup.start(draft);
  return { quote: handle.quote, receipt: yield* handle.result };
});

const resumeAndAwait = Effect.gen(function* () {
  const topup = yield* Topup;
  const handles = yield* topup.resumePending();
  const first = handles[0];
  return {
    count: handles.length,
    receipt: first === undefined ? null : yield* first.result,
  };
});

describe("Topup", () => {
  it("keeps waiting when the claim sees stale UNPAID after settlement", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters } = makeWallet({
      states: [
        quoteResponse("PAID"),
        quoteResponse("UNPAID"),
        quoteResponse("PAID"),
      ],
    });
    const { run, events } = makeHarness(wallet, storage);

    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1000 seconds");
        return yield* runOnTestClock(startAndAwait, "5 seconds");
      }).pipe(Effect.provide(TestClock.layer())),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt.amount).toBe(16);
    expect(mintCounters).toEqual([1]);
    expect(proofsIn(await storedProofs(storage), "available")).toHaveLength(2);
    expect(await pendingTopups(storage)).toEqual([]);
    expect(
      events
        .filter((event) => event._tag === "QuoteStateChanged")
        .map((event) => event.state),
    ).toEqual(["UNPAID", "PAID", "UNPAID", "PAID"]);
  });

  it("mints available proofs once the quote reports paid", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters } = makeWallet({
      states: [quoteResponse("PAID")],
    });
    const { run, events } = makeHarness(wallet, storage);

    const exit = await run(startAndAwait);

    assert(Exit.isSuccess(exit));
    expect(exit.value.quote.invoice).toBe(invoice);
    expect(exit.value.quote.quoteId).toBe(quoteId);
    expect(exit.value.receipt.amount).toBe(16);
    expect(exit.value.receipt.quoteId).toBe(quoteId);

    const proofs = await storedProofs(storage);
    expect(proofs).toHaveLength(2);
    expect(proofs.every((proof) => proof.state === "available")).toBe(true);
    expect(proofs.every((proof) => proof.operationId === null)).toBe(true);

    // Counters floor at 1, and the whole reserved block is burned.
    expect(mintCounters).toEqual([1]);
    expect(await Effect.runPromise(storage.kv.get(counterKey))).toBe("65");

    // The operation closes with the receipt naming it.
    const operation = await onlyTopup(storage);
    expect(operation).toMatchObject({
      id: exit.value.receipt.operationId,
      status: "done",
      counter: 1,
    });

    const quoteEvents = events.filter(
      (event) => event._tag === "QuoteStateChanged",
    );
    expect(quoteEvents.map((event) => event.state)).toEqual(["UNPAID", "PAID"]);
    expect(
      events.some(
        (event) =>
          event._tag === "OperationSucceeded" &&
          event.name === "topup.complete",
      ),
    ).toBe(true);
    expect(events).toContainEqual(
      expect.objectContaining({
        _tag: "ProofsChanged",
        to: "available",
        amount: 16,
        reason: "topup",
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        _tag: "OperationChanged",
        kind: "topup",
        from: "pending",
        to: "done",
      }),
    );
  });

  it.each([
    { advertised: true, sent: "coffee" },
    { advertised: false, sent: undefined },
  ])(
    "passes the description to the quote only when the mint advertises it (advertised: $advertised)",
    async ({ advertised, sent }) => {
      const storage = freshStorage();
      const quoteArgs: Array<[unknown, string | undefined]> = [];
      const { wallet } = makeWallet({ states: [quoteResponse("PAID")] });
      const described: LoadedWallet = {
        ...wallet,
        getMintInfo: () =>
          new CashuMintInfo({
            ...websocketMintInfo([]),
            nuts: {
              "4": {
                methods: [
                  {
                    method: "bolt11",
                    unit: "sat",
                    min_amount: null,
                    max_amount: null,
                    ...(advertised ? { description: true } : {}),
                  },
                ],
                disabled: false,
              },
              "5": { methods: [], disabled: false },
            },
          }),
        createMintQuoteBolt11: (amount, description) => {
          quoteArgs.push([amount, description]);
          return Promise.resolve(quoteResponse("UNPAID"));
        },
      };
      const { run } = makeHarness(described, storage);

      const exit = await run(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const handle = yield* topup.start(
            new TopupDraft({
              mint,
              amount: Amount.make(16),
              description: "coffee",
            }),
          );
          return yield* handle.result;
        }),
      );

      assert(Exit.isSuccess(exit));
      expect(quoteArgs).toEqual([[16, sent]]);
    },
  );

  it("resumes an interrupted topup on a fresh runtime over the same storage", async () => {
    const storage = freshStorage();

    // First run: the quote is created but the invoice is never paid, and the
    // runtime goes away while the topup is still pending.
    const first = makeWallet({ states: [quoteResponse("UNPAID")] });
    const interrupted = await makeHarness(first.wallet, storage).run(
      Effect.gen(function* () {
        const handle = yield* (yield* Topup).start(draft);
        return handle.quote;
      }),
    );
    assert(Exit.isSuccess(interrupted));
    expect(interrupted.value.invoice).toBe(invoice);
    expect(await pendingTopups(storage)).toHaveLength(1);
    expect(first.mintCounters).toEqual([]);

    // Second run: same storage, nothing in memory. The invoice was paid in
    // the meantime and the topup finishes itself.
    const second = makeWallet({ states: [quoteResponse("PAID")] });
    const { run } = makeHarness(second.wallet, storage);
    const resumed = await run(resumeAndAwait);

    assert(Exit.isSuccess(resumed));
    expect(resumed.value.count).toBe(1);
    expect(resumed.value.receipt?.amount).toBe(16);

    expect(proofsIn(await storedProofs(storage), "available")).toHaveLength(2);
    expect((await onlyTopup(storage)).status).toBe("done");
  });

  it("reclaims proofs a lost response already had signed, without minting twice", async () => {
    const storage = freshStorage();

    const interrupting = makeWallet({
      states: [quoteResponse("PAID")],
      // The mint signs the outputs, then the response is lost in transit.
      mintProofs: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const crashed = await makeHarness(interrupting.wallet, storage).run(
      Effect.result(startAndAwait),
    );
    assert(Exit.isSuccess(crashed));
    assert(crashed.value._tag === "Failure");
    expect(crashed.value.failure._tag).toBe("MintUnreachable");

    // The reserved slot survived the crash, so the resume re-derives exactly
    // the outputs the mint signed.
    expect(await pendingTopups(storage)).toMatchObject([{ counter: 1 }]);
    expect(interrupting.mintCounters).toEqual([1]);

    const resuming = makeWallet({
      states: [quoteResponse("ISSUED")],
      restore: () =>
        Promise.resolve({ proofs: mintedProofs, lastCounterWithSignature: 2 }),
    });
    const resumed = await makeHarness(resuming.wallet, storage).run(
      resumeAndAwait,
    );

    assert(Exit.isSuccess(resumed));
    expect(resumed.value.receipt?.amount).toBe(16);
    // Reclaimed, never re-minted.
    expect(resuming.mintCounters).toEqual([]);
    expect(resuming.restoreCalls).toEqual([{ start: 1, count: 64 }]);

    expect(proofsIn(await storedProofs(storage), "available")).toHaveLength(2);
    expect((await onlyTopup(storage)).status).toBe("done");
  });

  it.each([
    { counter: 1, restored: [] },
    { counter: 1, restored: mintedProofs, spent: true },
    { counter: null, restored: [] },
  ])(
    "closes an operation whose issued quote holds none of its outputs (counter $counter)",
    async ({ counter, restored, spent }) => {
      const storage = freshStorage();
      await writePendingTopup(storage, { counter });
      const resuming = makeWallet({
        states: [quoteResponse("ISSUED")],
        restore: () =>
          Promise.resolve({ proofs: restored, lastCounterWithSignature: 2 }),
      });
      const wallet: LoadedWallet =
        spent === true
          ? {
              ...resuming.wallet,
              checkProofsStates: answerProofStates(() => "SPENT"),
            }
          : resuming.wallet;

      const resumed = await makeHarness(wallet, storage).run(
        Effect.result(resumeAndAwait),
      );

      assert(Exit.isSuccess(resumed));
      assert(resumed.value._tag === "Failure");
      expect(resumed.value.failure._tag).toBe("QuoteAlreadyIssued");
      expect(resuming.mintCounters).toEqual([]);
      expect((await onlyTopup(storage)).status).toBe("failed");
    },
  );

  it("keeps the operation when the mint has not confirmed its restored outputs spent", async () => {
    const storage = freshStorage();
    await writePendingTopup(storage, { counter: 1 });
    const resuming = makeWallet({
      states: [quoteResponse("ISSUED")],
      restore: () =>
        Promise.resolve({ proofs: mintedProofs, lastCounterWithSignature: 2 }),
    });
    const wallet: LoadedWallet = {
      ...resuming.wallet,
      checkProofsStates: answerProofStates(() => "PENDING"),
    };

    const resumed = await makeHarness(wallet, storage).run(
      Effect.result(resumeAndAwait),
    );

    assert(Exit.isSuccess(resumed));
    assert(resumed.value._tag === "Failure");
    expect(resumed.value.failure._tag).toBe("MintRejected");
    expect(await pendingTopups(storage)).toHaveLength(1);
  });

  it("resolves to the stored proofs when they landed before the crash", async () => {
    const storage = freshStorage();
    const first = makeWallet({ states: [quoteResponse("PAID")] });
    const done = await makeHarness(first.wallet, storage).run(startAndAwait);
    assert(Exit.isSuccess(done));

    // The proofs were written but the operation never closed — the one
    // window `persistMinted` leaves open. Resuming must find the stored
    // proofs rather than import them a second time.
    const operation = await onlyTopup(storage);
    await Effect.runPromise(
      storage.operations.update(operation.id, { status: "pending" }),
    );

    const resuming = makeWallet({
      states: [quoteResponse("ISSUED")],
      restore: () =>
        Promise.resolve({ proofs: mintedProofs, lastCounterWithSignature: 2 }),
    });
    const resumed = await makeHarness(resuming.wallet, storage).run(
      resumeAndAwait,
    );

    assert(Exit.isSuccess(resumed));
    expect(resumed.value.receipt?.operationId).toBe(
      done.value.receipt.operationId,
    );

    expect(await storedProofs(storage)).toHaveLength(2);
    expect((await onlyTopup(storage)).status).toBe("done");
  });

  it("polls every 5 s for five minutes, then every minute, then every five minutes", async () => {
    const storage = freshStorage();
    await writePendingTopup(storage, { counter: null, createdAt: 1000 });
    let checks = 0;
    const { wallet } = makeWallet({
      states: [],
      check: () => {
        checks += 1;
        return Promise.resolve(quoteResponse("UNPAID"));
      },
    });
    const { run } = makeHarness(wallet, storage);

    /** Moves the clock `seconds` ahead in `step`s, letting each poll land. */
    const advance = (seconds: number, step: number) =>
      Effect.gen(function* () {
        for (let left = seconds; left > 0; left -= step) {
          yield* settlePromises;
          yield* TestClock.adjust(`${Math.min(step, left)} seconds`);
        }
      });
    const pollsOver = (seconds: number, step: number) =>
      Effect.gen(function* () {
        const before = checks;
        yield* advance(seconds, step);
        return checks - before;
      });

    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1000 seconds");
        yield* (yield* Topup).resumePending();
        yield* advance(2, 1);
        const fresh = yield* pollsOver(60, 1); // age 2 → 62
        yield* advance(330 - 62, 5);
        const afterFiveMinutes = yield* pollsOver(120, 5); // 330 → 450
        yield* advance(3690 - 450, 60);
        const afterOneHour = yield* pollsOver(600, 60); // 3690 → 4290
        return { fresh, afterFiveMinutes, afterOneHour };
      }).pipe(Effect.provide(TestClock.layer())),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toEqual({
      fresh: 12,
      afterFiveMinutes: 2,
      afterOneHour: 2,
    });
    expect(await pendingTopups(storage)).toHaveLength(1);
  });

  it("fails with QuoteExpired and closes the operation once an unpaid quote expires", async () => {
    const storage = freshStorage();
    const expired = Math.floor(Date.now() / 1000) - 60;
    const { wallet } = makeWallet({
      created: quoteResponse("UNPAID", expired),
      states: [quoteResponse("UNPAID", expired)],
    });
    const { run } = makeHarness(wallet, storage);

    const exit = await run(Effect.result(startAndAwait));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("QuoteExpired");
    expect(await storedProofs(storage)).toEqual([]);
    expect((await onlyTopup(storage)).status).toBe("failed");
  });

  it("keeps the operation when the mint is unreachable across the deadline", async () => {
    const storage = freshStorage();
    const { wallet } = makeWallet({
      // The TestClock starts the topup at t=1000s, so this deadline passes
      // 10s into the poll — well before the failure cap ends it.
      created: quoteResponse("UNPAID", 1010),
      states: [],
      check: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const { run } = makeHarness(wallet, storage);

    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1000 seconds");
        return yield* runOnTestClock(Effect.result(startAndAwait), "5 seconds");
      }).pipe(Effect.provide(TestClock.layer())),
    );

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    // Unreachable, not expired: only the mint's own UNPAID answer may expire
    // a quote — it might have been paid while we could not check.
    expect(exit.value.failure._tag).toBe("MintUnreachable");
    expect(await pendingTopups(storage)).toHaveLength(1);
  });

  it("rescues a paid quote whose operation outlived its deadline", async () => {
    const storage = freshStorage();
    const expired = Math.floor(Date.now() / 1000) - 3600;
    // Crash window: the invoice was paid, but the process died before any
    // mint attempt reserved counters — the operation must not be pruned on
    // time.
    await writePendingTopup(storage, {
      counter: null,
      expiresAt: expired,
      createdAt: expired - 600,
    });

    const { wallet, mintCounters } = makeWallet({
      states: [quoteResponse("PAID")],
    });
    const resumed = await makeHarness(wallet, storage).run(resumeAndAwait);

    assert(Exit.isSuccess(resumed));
    expect(resumed.value.count).toBe(1);
    expect(resumed.value.receipt?.amount).toBe(16);
    expect(mintCounters).toEqual([1]);
    expect((await onlyTopup(storage)).status).toBe("done");
  });

  it("closes an expired operation once the mint confirms it unpaid on resume", async () => {
    const storage = freshStorage();
    const expired = Math.floor(Date.now() / 1000) - 3600;
    await writePendingTopup(storage, {
      counter: null,
      expiresAt: expired,
      createdAt: expired - 600,
    });

    const { wallet } = makeWallet({ states: [quoteResponse("UNPAID")] });
    const resumed = await makeHarness(wallet, storage).run(
      Effect.gen(function* () {
        const handles = yield* (yield* Topup).resumePending();
        const first = handles[0];
        return first === undefined ? null : yield* Effect.result(first.result);
      }),
    );

    assert(Exit.isSuccess(resumed));
    assert(resumed.value?._tag === "Failure");
    expect(resumed.value.failure._tag).toBe("QuoteExpired");
    expect((await onlyTopup(storage)).status).toBe("failed");
  });

  it("moves past a counter collision and mints on the recovered slot", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters } = makeWallet({
      states: [quoteResponse("PAID")],
      mintProofs: (counter) =>
        counter === 1
          ? Promise.reject(
              new MintOperationError(
                11005,
                "outputs have already been signed before",
              ),
            )
          : Promise.resolve(mintedProofs),
      restore: () =>
        Promise.resolve({ proofs: [], lastCounterWithSignature: 100 }),
    });
    const { run } = makeHarness(wallet, storage);

    const exit = await run(startAndAwait);

    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt.amount).toBe(16);
    // The NUT-09 probe found signatures past the reserved block, so the retry
    // starts beyond them rather than at the block's end.
    expect(mintCounters).toEqual([1, 101]);
    expect(await onlyTopup(storage)).toMatchObject({
      status: "done",
      counter: 101,
    });
  });

  it("surfaces a definitive mint rejection and keeps the operation for a retry", async () => {
    const storage = freshStorage();
    const { wallet } = makeWallet({
      states: [quoteResponse("PAID")],
      mintProofs: () =>
        Promise.reject(new MintOperationError(20002, "quote already issued")),
    });
    const { run } = makeHarness(wallet, storage);

    const exit = await run(Effect.result(startAndAwait));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("MintRejected");
    // A reserved counter means the invoice was paid: the operation must
    // outlive the failure so the funds stay reclaimable.
    expect(await pendingTopups(storage)).toMatchObject([{ counter: 1 }]);
  });

  it.each(["QuoteExpired", "MintRejected", "MintUnreachable"])(
    "surfaces %s and cancels an unsettled NUT-17 subscription",
    async (errorTag) => {
      const storage = freshStorage();
      let checks = 0;
      let cancelled = 0;
      let disconnects = 0;
      const { wallet, mintCounters } = makeWallet({
        created: quoteResponse("UNPAID", 990),
        states: [],
        check: () => {
          checks += 1;
          if (errorTag === "MintRejected") {
            return Promise.reject(
              new MintOperationError(10000, "quote not found"),
            );
          }
          if (errorTag === "MintUnreachable") {
            return Promise.reject(new TypeError("Failed to fetch"));
          }
          return Promise.resolve(quoteResponse("UNPAID", 990));
        },
      });
      const { run } = makeHarness(
        fakeWallet({
          ...wallet,
          getMintInfo: () => new CashuMintInfo(websocketMintInfo()),
          mint: {
            ...wallet.mint,
            disconnectWebSocket: () => {
              disconnects += 1;
            },
          },
          on: {
            mintQuoteUpdates: () =>
              Promise.resolve(() => {
                cancelled += 1;
              }),
          },
        }),
        storage,
      );

      const exit = await run(
        Effect.gen(function* () {
          yield* TestClock.adjust("1000 seconds");
          return yield* runOnTestClock(
            Effect.gen(function* () {
              const outcome = yield* Effect.result(startAndAwait);
              // A subscription that lands after the race interrupted it
              // cancels itself once its promise settles.
              yield* Effect.promise(() => Promise.resolve());
              // Capture cleanup before the outer scope closes.
              return { outcome, cancelled, disconnects };
            }).pipe(Effect.timeoutOption("60 seconds")),
            "5 seconds",
          );
        }).pipe(Effect.provide(TestClock.layer())),
      );

      assert(Exit.isSuccess(exit));
      assert(exit.value._tag === "Some");
      const result = exit.value.value;
      assert(result.outcome._tag === "Failure");
      expect(result.outcome.failure._tag).toBe(errorTag);
      expect(result.cancelled).toBe(1);
      expect(result.disconnects).toBe(1);
      expect(checks).toBe(errorTag === "MintUnreachable" ? 10 : 1);
      expect(mintCounters).toEqual([]);
      expect(await storedProofs(storage)).toEqual([]);
      expect((await onlyTopup(storage)).status).toBe(
        errorTag === "QuoteExpired" ? "failed" : "pending",
      );
    },
  );

  it("cancels both watchers when the topup scope closes", async () => {
    const storage = freshStorage();
    let checks = 0;
    let cancelled = 0;
    let disconnects = 0;
    const { wallet, mintCounters } = makeWallet({
      states: [],
      check: () => {
        checks += 1;
        return Promise.resolve(quoteResponse("UNPAID"));
      },
    });
    const { run } = makeHarness(
      fakeWallet({
        ...wallet,
        getMintInfo: () => new CashuMintInfo(websocketMintInfo()),
        mint: {
          ...wallet.mint,
          disconnectWebSocket: () => {
            disconnects += 1;
          },
        },
        on: {
          mintQuoteUpdates: () =>
            Promise.resolve(() => {
              cancelled += 1;
            }),
        },
      }),
      storage,
    );

    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1000 seconds");
        yield* runOnTestClock(
          Effect.scoped(
            Effect.gen(function* () {
              yield* (yield* Topup).start(draft);
              yield* Effect.sleep("1 second");
            }),
          ),
          "1 second",
        );
        yield* TestClock.adjust("60 seconds");
      }).pipe(Effect.provide(TestClock.layer())),
    );

    assert(Exit.isSuccess(exit));
    expect(checks).toBe(1);
    expect(cancelled).toBe(1);
    expect(disconnects).toBe(1);
    expect(mintCounters).toEqual([]);
    expect(await pendingTopups(storage)).toHaveLength(1);
  });

  it("settles from a NUT-17 push without the poll ever seeing it paid", async () => {
    const storage = freshStorage();
    let cancelled = 0;
    let pushed = false;
    const { wallet, mintCounters } = makeWallet({
      states: [],
      // The mint answers UNPAID over HTTP until it has pushed the settlement,
      // so only the subscription can end this topup: the poll's next tick is
      // 30 s away and the test never moves the clock.
      check: () => Promise.resolve(quoteResponse(pushed ? "PAID" : "UNPAID")),
    });
    const { run, events } = makeHarness(
      fakeWallet({
        ...wallet,
        getMintInfo: () => new CashuMintInfo(websocketMintInfo()),
        on: {
          mintQuoteUpdates: (ids, onUpdate) => {
            expect(ids).toEqual([quoteId]);
            queueMicrotask(() => {
              // What the mint replays on subscribe: still unpaid, and the
              // topup must keep waiting rather than try to mint on it.
              onUpdate(quoteResponse("UNPAID"));
              pushed = true;
              onUpdate(quoteResponse("PAID"));
            });
            return Promise.resolve(() => {
              cancelled += 1;
            });
          },
        },
      }),
      storage,
    );

    const exit = await run(startAndAwait);

    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt.amount).toBe(16);
    expect(mintCounters).toEqual([1]);
    expect(await pendingTopups(storage)).toEqual([]);
    // The socket is closed again once it has delivered.
    expect(cancelled).toBe(1);

    const paid = events.find(
      (event) => event._tag === "QuoteStateChanged" && event.state === "PAID",
    );
    assert(paid?._tag === "QuoteStateChanged");
    expect(paid.via).toBe("subscription");
  });

  it("falls back to the poll when the subscription cannot be established", async () => {
    const storage = freshStorage();
    const { wallet } = makeWallet({ states: [quoteResponse("PAID")] });
    const { run, events } = makeHarness(
      fakeWallet({
        ...wallet,
        getMintInfo: () => new CashuMintInfo(websocketMintInfo()),
        on: {
          mintQuoteUpdates: () => Promise.reject(new Error("socket refused")),
        },
      }),
      storage,
    );

    const exit = await run(
      Effect.gen(function* () {
        // The TestClock starts at 0, which is not a UnixSeconds.
        yield* TestClock.adjust("1000 seconds");
        return yield* runOnTestClock(startAndAwait, "5 seconds");
      }).pipe(Effect.provide(TestClock.layer())),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt.amount).toBe(16);
    const paid = events.find(
      (event) => event._tag === "QuoteStateChanged" && event.state === "PAID",
    );
    assert(paid?._tag === "QuoteStateChanged");
    expect(paid.via).toBe("poll");
  });

  it("re-subscribes after the socket drops and settles on the replayed state", async () => {
    const storage = freshStorage();
    let subscriptions = 0;
    let pushed = false;
    const { wallet } = makeWallet({
      states: [],
      check: () => Promise.resolve(quoteResponse(pushed ? "PAID" : "UNPAID")),
    });
    const { run, events } = makeHarness(
      fakeWallet({
        ...wallet,
        getMintInfo: () => new CashuMintInfo(websocketMintInfo()),
        on: {
          mintQuoteUpdates: (_ids, onUpdate, onError) => {
            subscriptions += 1;
            const attempt = subscriptions;
            queueMicrotask(() => {
              if (attempt === 1) {
                // The OS tore the socket down while the app was backgrounded.
                onError(new Error("WebSocket closed (code 1006)"));
                return;
              }
              // The mint replays the state on subscribe, so the settlement
              // missed while disconnected arrives with the new subscription.
              pushed = true;
              onUpdate(quoteResponse("PAID"));
            });
            return Promise.resolve(() => undefined);
          },
        },
      }),
      storage,
    );

    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1000 seconds");
        // Short enough that the poll never reaches its own next tick before
        // the backoff lets the second subscription through.
        return yield* runOnTestClock(startAndAwait, "1 second");
      }).pipe(Effect.provide(TestClock.layer())),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt.amount).toBe(16);
    expect(subscriptions).toBeGreaterThanOrEqual(2);
    const paid = events.find(
      (event) => event._tag === "QuoteStateChanged" && event.state === "PAID",
    );
    assert(paid?._tag === "QuoteStateChanged");
    expect(paid.via).toBe("subscription");
  });

  it("closes the mint socket once the settled topup no longer needs it", async () => {
    const storage = freshStorage();
    let disconnects = 0;
    let pushed = false;
    const { wallet } = makeWallet({
      states: [],
      check: () => Promise.resolve(quoteResponse(pushed ? "PAID" : "UNPAID")),
    });
    const { run } = makeHarness(
      fakeWallet({
        ...wallet,
        getMintInfo: () => new CashuMintInfo(websocketMintInfo()),
        // cashu-ts shares one socket per mint and leaves it open; a plain-Node
        // consumer would never exit if the topup did not close it.
        mint: {
          ...wallet.mint,
          disconnectWebSocket: () => {
            disconnects += 1;
          },
        },
        on: {
          mintQuoteUpdates: (_ids, onUpdate) => {
            queueMicrotask(() => {
              pushed = true;
              onUpdate(quoteResponse("PAID"));
            });
            return Promise.resolve(() => undefined);
          },
        },
      }),
      storage,
    );

    const exit = await run(startAndAwait);

    assert(Exit.isSuccess(exit));
    expect(disconnects).toBe(1);
  });

  it("ignores a websocket that cannot push this method or unit", async () => {
    const storage = freshStorage();
    const { wallet } = makeWallet({ states: [quoteResponse("PAID")] });
    const { run } = makeHarness(
      fakeWallet({
        ...wallet,
        // Proof states only: nothing this topup could subscribe to.
        getMintInfo: () =>
          new CashuMintInfo(websocketMintInfo(["proof_state"])),
        on: {
          mintQuoteUpdates: () =>
            Promise.reject(new Error("must not subscribe")),
        },
      }),
      storage,
    );

    const exit = await run(startAndAwait);

    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt.amount).toBe(16);
  });
});

const lockingKey = QuoteLockingKey.make("ab".repeat(32));

const paidQuote = (locked: boolean) =>
  new PaidQuoteDraft({
    quoteId: QuoteId.make(quoteId),
    mint,
    amount: Amount.make(16),
    invoice: Bolt11Invoice.make(invoice),
    expiresAt: null,
    locked,
  });

const adoptAndAwait = (draft: PaidQuoteDraft, key?: QuoteLockingKey) =>
  Effect.gen(function* () {
    const topup = yield* Topup;
    return yield* Effect.result(
      topup.adopt(draft, key === undefined ? {} : { lockingKey: key }),
    );
  });

describe("Topup.adopt", () => {
  it("mints a quote someone else paid into available proofs", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters, mintConfigs } = makeWallet({
      states: [quoteResponse("PAID")],
    });
    const { run, events } = makeHarness(wallet, storage);

    const exit = await run(adoptAndAwait(paidQuote(false)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Success");
    expect(exit.value.success.amount).toBe(16);
    expect(exit.value.success.quoteId).toBe(quoteId);
    expect(mintCounters).toEqual([1]);
    expect(mintConfigs).toEqual([undefined]);

    expect(proofsIn(await storedProofs(storage), "available")).toHaveLength(2);
    expect(await onlyTopup(storage)).toMatchObject({
      id: exit.value.success.operationId,
      status: "done",
      locked: false,
    });
    expect(
      events.some(
        (event) =>
          event._tag === "OperationSucceeded" && event.name === "topup.adopt",
      ),
    ).toBe(true);
  });

  it("hands the locking key to the mint call for a locked quote", async () => {
    const storage = freshStorage();
    const { wallet, mintConfigs } = makeWallet({
      states: [quoteResponse("PAID")],
    });
    const { run, events } = makeHarness(wallet, storage);

    const exit = await run(adoptAndAwait(paidQuote(true), lockingKey));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Success");
    expect(mintConfigs).toEqual([{ privkey: lockingKey }]);
    expect((await onlyTopup(storage)).locked).toBe(true);
    // The key must never leave through the inspector or the store.
    expect(JSON.stringify(events)).not.toContain(lockingKey);
    expect(JSON.stringify(await topupOperations(storage))).not.toContain(
      lockingKey,
    );
  });

  it("rejects a locked quote without its key before touching the mint", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters } = makeWallet({
      states: [quoteResponse("PAID")],
    });
    const { run } = makeHarness(wallet, storage);

    const exit = await run(adoptAndAwait(paidQuote(true)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("MintRejected");
    expect(mintCounters).toEqual([]);
    expect(await topupOperations(storage)).toEqual([]);
  });

  it("leaves a quote another wallet already minted alone", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters, restoreCalls } = makeWallet({
      states: [quoteResponse("ISSUED")],
    });
    const { run } = makeHarness(wallet, storage);

    const exit = await run(adoptAndAwait(paidQuote(false)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("QuoteAlreadyIssued");
    expect(mintCounters).toEqual([]);
    expect(restoreCalls).toEqual([]);
    expect(await topupOperations(storage)).toEqual([]);
    expect(await Effect.runPromise(storage.kv.get(counterKey))).toBeNull();
  });

  it("treats a quote the mint still calls unpaid as a rejection", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters } = makeWallet({
      states: [quoteResponse("UNPAID")],
    });
    const { run } = makeHarness(wallet, storage);

    const exit = await run(adoptAndAwait(paidQuote(false)));

    assert(Exit.isSuccess(exit));
    assert(exit.value._tag === "Failure");
    expect(exit.value.failure._tag).toBe("MintRejected");
    expect(mintCounters).toEqual([]);
    expect(await topupOperations(storage)).toEqual([]);
  });

  it("resumes an adopted locked quote after a crash, key in hand", async () => {
    const storage = freshStorage();
    const crashing = makeWallet({
      states: [quoteResponse("PAID")],
      mintProofs: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const crashed = await makeHarness(crashing.wallet, storage).run(
      adoptAndAwait(paidQuote(true), lockingKey),
    );
    assert(Exit.isSuccess(crashed));
    assert(crashed.value._tag === "Failure");
    expect(crashed.value.failure._tag).toBe("MintUnreachable");
    expect(await pendingTopups(storage)).toMatchObject([
      { locked: true, counter: 1 },
    ]);

    // Without the key the resumed operation fails before any mint call and
    // stays put; with it, the interrupted attempt finishes on its slot.
    const keyless = makeWallet({ states: [quoteResponse("PAID")] });
    const stuck = await makeHarness(keyless.wallet, storage).run(
      Effect.gen(function* () {
        const handles = yield* (yield* Topup).resumePending();
        const first = handles[0];
        return first === undefined ? null : yield* Effect.result(first.result);
      }),
    );
    assert(Exit.isSuccess(stuck));
    assert(stuck.value?._tag === "Failure");
    expect(stuck.value.failure._tag).toBe("MintRejected");
    expect(keyless.mintCounters).toEqual([]);
    expect(await pendingTopups(storage)).toHaveLength(1);

    const resuming = makeWallet({ states: [quoteResponse("PAID")] });
    const resumed = await makeHarness(resuming.wallet, storage).run(
      Effect.gen(function* () {
        const handles = yield* (yield* Topup).resumePending({ lockingKey });
        const first = handles[0];
        return first === undefined ? null : yield* first.result;
      }),
    );
    assert(Exit.isSuccess(resumed));
    expect(resumed.value?.amount).toBe(16);
    expect(resuming.mintCounters).toEqual([1]);
    expect(resuming.mintConfigs).toEqual([{ privkey: lockingKey }]);
    expect((await onlyTopup(storage)).status).toBe("done");
  });

  it("carries a legacy key-value record over into a topup operation", async () => {
    const storage = freshStorage();
    const legacyKey =
      LEGACY_PENDING_TOPUP_KEY_PREFIX +
      [mint, quoteId].map(encodeURIComponent).join(".");
    // Written before the `locked` flag existed, by an attempt that reserved
    // slot 1 and lost the mint's response.
    await Effect.runPromise(
      storage.kv.set(
        legacyKey,
        JSON.stringify({
          quoteId,
          mint,
          unit: "sat",
          keysetId: KEYSET_HEX,
          amount: 16,
          invoice,
          expiresAt: null,
          createdAt: Math.floor(Date.now() / 1000),
          mintCounter: 1,
        }),
      ),
    );
    const { wallet, mintCounters, restoreCalls } = makeWallet({
      states: [quoteResponse("ISSUED")],
      restore: () =>
        Promise.resolve({ proofs: mintedProofs, lastCounterWithSignature: 2 }),
    });
    const resumed = await makeHarness(wallet, storage).run(resumeAndAwait);

    assert(Exit.isSuccess(resumed));
    expect(resumed.value.receipt?.amount).toBe(16);
    // The carried-over slot is reclaimed, never minted again.
    expect(mintCounters).toEqual([]);
    expect(restoreCalls).toEqual([{ start: 1, count: 64 }]);
    expect(await onlyTopup(storage)).toMatchObject({
      kind: "topup",
      status: "done",
      mint,
      quoteId,
      amount: 16,
      counter: 1,
      locked: false,
    });
    expect(
      await Effect.runPromise(
        storage.kv.listKeys(LEGACY_PENDING_TOPUP_KEY_PREFIX),
      ),
    ).toEqual([]);
  });
});

describe("Topup.start with a locking key", () => {
  /** The compressed secp256k1 pubkey of `lockingKey`. */
  const lockingPubkey =
    "0381aaadc8a5e83f4576df823cf22a5b1969cf704a0d5f6f68bd757410c9917aac";
  const nut20MintInfo = mintInfoWithNut20(true);

  const startLockedAndAwait = Effect.gen(function* () {
    const topup = yield* Topup;
    const handle = yield* topup.start(draft, { lockingKey });
    return { quote: handle.quote, receipt: yield* handle.result };
  });

  it("locks the quote to the key's pubkey where the mint supports NUT-20", async () => {
    const storage = freshStorage();
    const { wallet, lockedTo, mintConfigs } = makeWallet({
      mintInfo: nut20MintInfo,
      states: [quoteResponse("PAID")],
    });
    const { run, events } = makeHarness(wallet, storage);

    const exit = await run(startLockedAndAwait);

    assert(Exit.isSuccess(exit));
    expect(exit.value.quote.locked).toBe(true);
    expect(exit.value.receipt.amount).toBe(16);
    expect(lockedTo).toEqual([lockingPubkey]);
    expect(mintConfigs).toEqual([{ privkey: lockingKey }]);
    expect(await onlyTopup(storage)).toMatchObject({
      status: "done",
      locked: true,
    });
    expect(JSON.stringify(events)).not.toContain(lockingKey);
    expect(events).toContainEqual(
      expect.objectContaining({
        _tag: "OperationSucceeded",
        name: "topup.start",
        result: expect.objectContaining({ locked: true }),
      }),
    );
  });

  it("falls back to an unlocked quote when the mint lacks NUT-20", async () => {
    const storage = freshStorage();
    const { wallet, lockedTo, mintConfigs } = makeWallet({
      mintInfo: mintInfoWithNut20(false),
      states: [quoteResponse("PAID")],
    });

    const exit = await makeHarness(wallet, storage).run(startLockedAndAwait);

    assert(Exit.isSuccess(exit));
    expect(exit.value.quote.locked).toBe(false);
    expect(lockedTo).toEqual([]);
    expect(mintConfigs).toEqual([undefined]);
    expect((await onlyTopup(storage)).locked).toBe(false);
  });

  it("stays unlocked without a key, whatever the mint supports", async () => {
    const storage = freshStorage();
    const { wallet, lockedTo } = makeWallet({
      mintInfo: nut20MintInfo,
      states: [quoteResponse("PAID")],
    });

    const exit = await makeHarness(wallet, storage).run(startAndAwait);

    assert(Exit.isSuccess(exit));
    expect(exit.value.quote.locked).toBe(false);
    expect(lockedTo).toEqual([]);
  });

  it("mints a locked quote after a restart only when the key comes back", async () => {
    const storage = freshStorage();
    const first = makeWallet({
      mintInfo: nut20MintInfo,
      states: [quoteResponse("UNPAID")],
    });
    const started = await makeHarness(first.wallet, storage).run(
      Effect.flatMap(Topup, (topup) => topup.start(draft, { lockingKey })),
    );
    assert(Exit.isSuccess(started));
    expect(await pendingTopups(storage)).toMatchObject([{ locked: true }]);

    const keyless = makeWallet({ states: [quoteResponse("PAID")] });
    const stuck = await makeHarness(keyless.wallet, storage).run(
      Effect.gen(function* () {
        const handles = yield* (yield* Topup).resumePending();
        const first = handles[0];
        return first === undefined ? null : yield* Effect.result(first.result);
      }),
    );
    assert(Exit.isSuccess(stuck));
    assert(stuck.value?._tag === "Failure");
    expect(stuck.value.failure._tag).toBe("MintRejected");
    expect(keyless.mintCounters).toEqual([]);
    expect(await pendingTopups(storage)).toHaveLength(1);

    const resuming = makeWallet({ states: [quoteResponse("PAID")] });
    const resumed = await makeHarness(resuming.wallet, storage).run(
      Effect.gen(function* () {
        const handles = yield* (yield* Topup).resumePending({ lockingKey });
        const first = handles[0];
        return first === undefined ? null : yield* first.result;
      }),
    );
    assert(Exit.isSuccess(resumed));
    expect(resumed.value?.amount).toBe(16);
    expect(resuming.mintConfigs).toEqual([{ privkey: lockingKey }]);
    expect((await onlyTopup(storage)).status).toBe("done");
  });
});

describe("Topup watchers", () => {
  /** A mint whose quotes stay UNPAID until paid; minting one issues it. */
  const quoteMint = () => {
    const states = new Map<string, "UNPAID" | "PAID" | "ISSUED">();
    const mints: string[] = [];
    const checked: string[] = [];
    let created = 0;
    const control = { offline: false };
    const response = (quote: string): MintQuoteBolt11Response => ({
      quote,
      request: invoice,
      unit: "sat",
      amount: CashuAmount.from(16),
      state: states.get(quote) ?? "UNPAID",
      expiry: null,
    });
    const wallet = fakeWallet({
      keysetId: KEYSET_HEX,
      checkProofsStates: answerProofStates(),
      createMintQuoteBolt11: () => {
        created += 1;
        return Promise.resolve(response(`quote-${created}`));
      },
      checkMintQuoteBolt11: (quote) => {
        checked.push(quote);
        return control.offline
          ? Promise.reject(new TypeError("Failed to fetch"))
          : Promise.resolve(response(quote));
      },
      mintProofsBolt11: (_amount, quote) => {
        mints.push(quote);
        states.set(quote, "ISSUED");
        return Promise.resolve([
          proof(8, `${quote}-a`),
          proof(8, `${quote}-b`),
        ]);
      },
      restore: () => Promise.reject(new Error("restore unavailable")),
    });
    const pay = (quote: string) => {
      states.set(quote, "PAID");
    };
    return { wallet, mints, checked, pay, control };
  };

  const statusOf = (storage: Storage, quote: string) =>
    topupOperations(storage).then(
      (operations) =>
        operations.find((operation) => operation.quoteId === quote)?.status,
    );

  const step = Effect.andThen(settlePromises, TestClock.adjust("5 seconds"));

  /** Advances the clock until `done` holds. */
  const until = (done: () => boolean | Promise<boolean>) =>
    Effect.gen(function* () {
      for (let tick = 0; tick < 100; tick += 1) {
        if (yield* Effect.promise(async () => done())) return;
        yield* step;
      }
      return yield* Effect.die(new Error("condition never held"));
    });

  /** Waits every watcher out. */
  const finish = (handles: ReadonlyArray<TopupHandle>) =>
    runOnTestClock(
      Effect.forEach(handles, (handle) => Effect.exit(handle.result)),
      "5 seconds",
    );

  const onTestClock = <A, E>(
    program: Effect.Effect<A, E, Topup | Scope.Scope>,
  ) =>
    Effect.andThen(TestClock.adjust("1000 seconds"), program).pipe(
      Effect.provide(TestClock.layer()),
    );

  it("starts one watcher however often a pending quote is resumed", async () => {
    const storage = freshStorage();
    await writePendingTopup(storage, { counter: null, createdAt: 1000 });
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, storage);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const concurrent = yield* Effect.all(
            [topup.resumePending(), topup.resumePending()],
            { concurrency: "unbounded" },
          );
          yield* step;
          const later = yield* topup.resumePending();
          fake.pay(quoteId);
          const handles = [...concurrent, later].flat();
          yield* finish(handles);
          return handles.length;
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toBe(1);
    expect(fake.mints).toEqual([quoteId]);
    expect(await statusOf(storage, quoteId)).toBe("done");
  });

  it("leaves a quote to the start that persisted it while a resume reads", async () => {
    const storage = freshStorage();
    const gate = Effect.runSync(Deferred.make<void>());
    const gated: Storage = {
      ...storage,
      operations: {
        ...storage.operations,
        insert: (operation) =>
          Effect.tap(storage.operations.insert(operation), () =>
            Deferred.await(gate),
          ),
      },
    };
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, gated);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const starting = yield* Effect.forkChild(topup.start(draft));
          yield* until(() =>
            pendingTopups(storage).then((pending) => pending.length === 1),
          );
          const resumed = yield* topup.resumePending();
          yield* Deferred.succeed(gate, undefined);
          const started = yield* Fiber.join(starting);
          fake.pay(started.quote.quoteId);
          yield* finish([started, ...resumed]);
          return resumed.length;
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toBe(0);
    expect(fake.mints).toEqual(["quote-1"]);
    expect(await statusOf(storage, "quote-1")).toBe("done");
  });

  it("resumes an unwatched quote while another one is watched, and leaves that one alone", async () => {
    const storage = freshStorage();
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, storage);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const first = yield* topup.start(draft);
          yield* Effect.promise(() =>
            writePendingTopup(storage, {
              counter: null,
              createdAt: 1000,
              quoteId: "quote-2",
            }),
          );
          const resumed = yield* topup.resumePending();
          fake.pay("quote-2");
          yield* finish(resumed);
          const midway = {
            resumed: resumed.map((handle) => handle.quote.quoteId),
            mints: [...fake.mints],
            first: yield* Effect.promise(() => statusOf(storage, "quote-1")),
          };
          fake.pay("quote-1");
          yield* finish([first]);
          return midway;
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toEqual({
      resumed: ["quote-2"],
      mints: ["quote-2"],
      first: "pending",
    });
    expect(fake.mints).toEqual(["quote-2", "quote-1"]);
    expect(await statusOf(storage, "quote-1")).toBe("done");
    expect(await statusOf(storage, "quote-2")).toBe("done");
  });

  it("restarts a watcher that gave up offline on the next resume", async () => {
    const storage = freshStorage();
    const fake = quoteMint();
    fake.control.offline = true;
    const { run } = makeHarness(fake.wallet, storage);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const [gaveUp] = yield* finish([yield* topup.start(draft)]);
          fake.control.offline = false;
          const resumed = yield* topup.resumePending();
          fake.pay("quote-1");
          yield* finish(resumed);
          return { gaveUp, resumed: resumed.length };
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    assert(
      exit.value.gaveUp !== undefined && Exit.isFailure(exit.value.gaveUp),
    );
    expect(exit.value.resumed).toBe(1);
    expect(fake.mints).toEqual(["quote-1"]);
    expect(await statusOf(storage, "quote-1")).toBe("done");
  });

  it("frees the quote of a watcher that died", async () => {
    const storage = freshStorage();
    const fake = quoteMint();
    let loads = 0;
    const { run } = makeHarness(fake.wallet, storage, () => {
      loads += 1;
      // The start's load succeeds; its watcher's load dies.
      return loads === 2
        ? Effect.die(new Error("wallet blew up"))
        : Effect.succeed(fake.wallet);
    });

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const [died] = yield* finish([yield* topup.start(draft)]);
          const resumed = yield* topup.resumePending();
          fake.pay("quote-1");
          yield* finish(resumed);
          return { died, resumed: resumed.length };
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    assert(exit.value.died !== undefined && Exit.isFailure(exit.value.died));
    expect(exit.value.resumed).toBe(1);
    expect(fake.mints).toEqual(["quote-1"]);
    expect(await statusOf(storage, "quote-1")).toBe("done");
  });

  it("frees the quote when the watcher's scope closes", async () => {
    const storage = freshStorage();
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, storage);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          yield* Effect.scoped(topup.start(draft));
          const resumed = yield* topup.resumePending();
          fake.pay("quote-1");
          yield* finish(resumed);
          return resumed.length;
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toBe(1);
    expect(fake.mints).toEqual(["quote-1"]);
    expect(await statusOf(storage, "quote-1")).toBe("done");
  });

  it("does not watch again a quote whose watcher settled it while a resume read", async () => {
    const storage = freshStorage();
    const gate = Effect.runSync(Deferred.make<void>());
    const reads = { armed: false };
    const gated: Storage = {
      ...storage,
      operations: {
        ...storage.operations,
        loadAll: Effect.flatMap(storage.operations.loadAll, (operations) => {
          if (!reads.armed) return Effect.succeed(operations);
          reads.armed = false;
          return Effect.as(Deferred.await(gate), operations);
        }),
      },
    };
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, gated);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const watched = yield* topup.start(draft);
          reads.armed = true;
          const resuming = yield* Effect.forkChild(topup.resumePending());
          yield* until(() => !reads.armed);
          fake.pay("quote-1");
          yield* finish([watched]);
          yield* Deferred.succeed(gate, undefined);
          const resumed = yield* Fiber.join(resuming);
          yield* finish(resumed);
          return resumed.length;
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toBe(0);
    expect(fake.mints).toEqual(["quote-1"]);
    expect(await statusOf(storage, "quote-1")).toBe("done");
  });

  const legacyKey =
    LEGACY_PENDING_TOPUP_KEY_PREFIX +
    [mint, quoteId].map(encodeURIComponent).join(".");

  /** A pending topup as the pre-inventory releases kept it. */
  const writeLegacyTopup = (storage: Storage) =>
    Effect.runPromise(
      storage.kv.set(
        legacyKey,
        JSON.stringify({
          quoteId,
          mint,
          unit: "sat",
          keysetId: KEYSET_HEX,
          amount: 16,
          invoice,
          expiresAt: null,
          createdAt: 1000,
          mintCounter: null,
        }),
      ),
    );

  it("never carries a legacy record over a topup operation already stored for its quote", async () => {
    const storage = freshStorage();
    const done = await writePendingTopup(storage, {
      counter: 1,
      createdAt: 1000,
    });
    await Effect.runPromise(
      storage.operations.update(done.id, { status: "done" }),
    );
    await writeLegacyTopup(storage);
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, storage);

    const exit = await run(
      onTestClock(
        Effect.map(
          Effect.flatMap(Topup, (topup) => topup.resumePending()),
          (handles) => handles.length,
        ),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toBe(0);
    expect(fake.checked).toEqual([]);
    expect(await onlyTopup(storage)).toMatchObject({
      status: "done",
      counter: 1,
    });
    expect(
      await Effect.runPromise(
        storage.kv.listKeys(LEGACY_PENDING_TOPUP_KEY_PREFIX),
      ),
    ).toEqual([]);
  });

  it("carries a legacy record over once while a stalled carry-over of it is pending", async () => {
    const storage = freshStorage();
    await writeLegacyTopup(storage);
    const gate = Effect.runSync(Deferred.make<void>());
    const inserts = { stalled: false };
    const gated: Storage = {
      ...storage,
      operations: {
        ...storage.operations,
        insert: (operation) => {
          if (inserts.stalled) return storage.operations.insert(operation);
          inserts.stalled = true;
          return Effect.andThen(
            Deferred.await(gate),
            storage.operations.insert(operation),
          );
        },
      },
    };
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, gated);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const stalled = yield* Effect.forkChild(topup.resumePending());
          yield* until(() => inserts.stalled);
          const other = yield* Effect.forkChild(topup.resumePending());
          fake.pay(quoteId);
          for (let tick = 0; tick < 5; tick += 1) yield* step;
          yield* Deferred.succeed(gate, undefined);
          const handles = [
            ...(yield* Fiber.join(stalled)),
            ...(yield* Fiber.join(other)),
          ];
          yield* finish(handles);
          return handles.length;
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toBe(1);
    expect(fake.mints).toEqual([quoteId]);
    expect(await onlyTopup(storage)).toMatchObject({ status: "done" });
  });

  it("leaves the quote an adopt holds to it while a resume runs", async () => {
    const storage = freshStorage();
    const gate = Effect.runSync(Deferred.make<void>());
    const inserts = { paused: false };
    const gated: Storage = {
      ...storage,
      operations: {
        ...storage.operations,
        insert: (operation) =>
          Effect.tap(storage.operations.insert(operation), () => {
            inserts.paused = true;
            return Deferred.await(gate);
          }),
      },
    };
    const fake = quoteMint();
    fake.pay(quoteId);
    const { run } = makeHarness(fake.wallet, gated);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const adopting = yield* Effect.forkChild(
            topup.adopt(paidQuote(false)),
          );
          yield* until(() => inserts.paused);
          const resumed = yield* topup.resumePending();
          for (let tick = 0; tick < 5; tick += 1) yield* step;
          yield* Deferred.succeed(gate, undefined);
          const adopted = yield* Effect.result(Fiber.join(adopting));
          yield* finish(resumed);
          return { adopted, resumed: resumed.length };
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.resumed).toBe(0);
    assert(exit.value.adopted._tag === "Success");
    expect(exit.value.adopted.success.amount).toBe(16);
    expect(fake.mints).toEqual([quoteId]);
    expect(await onlyTopup(storage)).toMatchObject({ status: "done" });
  });

  it("leaves a quote a watcher holds to it instead of adopting it", async () => {
    const storage = freshStorage();
    await writePendingTopup(storage, { counter: null, createdAt: 1000 });
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, storage);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const watched = yield* topup.resumePending();
          yield* settlePromises;
          const checksBefore = fake.checked.length;
          fake.pay(quoteId);
          const adopted = yield* Effect.result(topup.adopt(paidQuote(false)));
          const adoptChecks = fake.checked.length - checksBefore;
          yield* finish(watched);
          return { adopted, adoptChecks };
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    assert(exit.value.adopted._tag === "Failure");
    expect(exit.value.adopted.failure._tag).toBe("QuoteInProgress");
    expect(exit.value.adoptChecks).toBe(0);
    expect(fake.mints).toEqual([quoteId]);
    expect(await onlyTopup(storage)).toMatchObject({ status: "done" });
  });

  it("asks the mint nothing and holds no quote when the watcher's scope is already closed", async () => {
    const storage = freshStorage();
    await writePendingTopup(storage, { counter: null, createdAt: 1000 });
    const fake = quoteMint();
    const { run } = makeHarness(fake.wallet, storage);

    const exit = await run(
      onTestClock(
        Effect.gen(function* () {
          const topup = yield* Topup;
          const closed = yield* Scope.make();
          yield* Scope.close(closed, Exit.void);
          const orphaned = yield* Scope.provide(topup.resumePending(), closed);
          yield* settlePromises;
          const checksInClosedScope = fake.checked.length;
          const resumed = yield* topup.resumePending();
          fake.pay(quoteId);
          yield* finish(resumed);
          return {
            orphaned: orphaned.length,
            checksInClosedScope,
            resumed: resumed.length,
          };
        }),
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value).toEqual({
      orphaned: 1,
      checksInClosedScope: 0,
      resumed: 1,
    });
    expect(fake.mints).toEqual([quoteId]);
    expect(await onlyTopup(storage)).toMatchObject({ status: "done" });
  });
});
