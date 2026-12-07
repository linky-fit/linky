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
  it("mints available proofs once the quote reports paid", async () => {
    const storage = freshStorage();
    const { wallet, mintCounters } = makeWallet({
      states: [quoteResponse("PAID")],
    });
    const { run } = makeHarness(wallet, storage);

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

  it("closes an operation whose issued quote holds none of its outputs", async () => {
    const storage = freshStorage();
    await writePendingTopup(storage, { counter: 1 });
    const resuming = makeWallet({
      states: [quoteResponse("ISSUED")],
      restore: () =>
        Promise.resolve({ proofs: [], lastCounterWithSignature: 2 }),
    });

    const resumed = await makeHarness(resuming.wallet, storage).run(
      Effect.result(resumeAndAwait),
    );

    assert(Exit.isSuccess(resumed));
    assert(resumed.value._tag === "Failure");
    expect(resumed.value.failure._tag).toBe("QuoteAlreadyIssued");
    expect(resuming.mintCounters).toEqual([]);
    expect((await onlyTopup(storage)).status).toBe("failed");
  });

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
    const { run } = makeHarness(wallet, storage);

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
});

describe("Topup watchers", () => {
  /** A mint whose quotes stay UNPAID until paid; minting one issues it. */
  const quoteMint = () => {
    const states = new Map<string, "UNPAID" | "PAID" | "ISSUED">();
    const mints: string[] = [];
    const checked: string[] = [];
    let created = 0;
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
        return Promise.resolve(response(quote));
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
    return { wallet, mints, checked, pay };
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
});
