import type { Proof } from "@cashu/cashu-ts";
import {
  createP2PKsecret,
  deriveSecretAndBlindingFactor,
  getEncodedToken,
  Keyset,
  MintOperationError,
} from "@cashu/cashu-ts";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Effect, Exit, Layer } from "effect";
import { TestClock } from "effect/testing";
import { MintRejected, MintUnreachable } from "../domain/errors";
import { P2pkUnlockingKey, p2pkPubkeyOf } from "../domain/p2pk";
import {
  CurrencyUnit,
  KeysetId,
  MintUrl,
  TokenText,
} from "../domain/primitives";
import { deterministicCounterKey } from "../internal/counters";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { inMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import {
  inMemoryOperationStore,
  makeInMemoryOperationStore,
} from "../ports/inMemoryOperationStore";
import { inMemoryProofStore } from "../ports/inMemoryProofStore";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import type {
  OperationStoreService,
  StoredOperation,
} from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import {
  answerProofStates,
  fakeMintInfo,
  fakeReceiveSwap,
  fakeKeyChain,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import type { ProofStateName } from "../testing/fakeWallet";
import { runOnTestClock } from "../testing/clock";
import { recordingInspector } from "../testing/inspector";
import {
  allProofs,
  secretsOf,
  seedProofs,
  seedTransfer,
} from "../testing/inventory";
import { parseTokenText } from "../token/codec";
import { ReceiveDraft } from "./domain";
import type { DeferredReceiveResult } from "./domain";
import { Receive } from "./Receive";

const mint = MintUrl.make("https://mint.example");
const counterKey = deterministicCounterKey({
  mint,
  unit: CurrencyUnit.make("sat"),
  keysetId: KeysetId.make(KEYSET_HEX),
});

// 6 sats in; the "mint" hands back 5 (its input fee).
const sourceProofs = [proof(4, "src-a"), proof(2, "src-b")];
const keysetOfAnotherMint = new MintRejected({
  mint,
  code: null,
  detail: "its keyset belongs to https://owner.example",
  keysetOwner: MintUrl.make("https://owner.example"),
});

const sourceToken = TokenText.make(
  getEncodedToken({ mint, unit: "sat", proofs: sourceProofs }),
);
const receivedProofs = [proof(4, "rcv-a"), proof(1, "rcv-b")];

const outputsAlreadySigned = () =>
  new MintOperationError(11005, "outputs have already been signed before");

interface FakeWalletArgs {
  /** The mint's keysets as the wallet knows them; none (fee-free) by default. */
  keysets?: Keyset[];
  /** Refreshes `keysets` from the mint; fails by default. */
  loadMint?: LoadedWallet["loadMint"];
  receive: (counter: number) => Promise<Proof[]>;
  restore?: () => Promise<{
    proofs: Proof[];
    lastCounterWithSignature?: number;
  }>;
  /** The mint's NUT-07 answer; everything unspent by default. */
  stateOf?: (secret: string) => ProofStateName;
  /** Replaces the NUT-07 answer `stateOf` gives. */
  checkProofsStates?: LoadedWallet["checkProofsStates"];
}

const makeWallet = (args: FakeWalletArgs) => {
  const receiveCounters: number[] = [];
  const restoreCalls: Array<{ start: number; count: number }> = [];
  const wallet = fakeWallet({
    keyChain: fakeKeyChain(args.keysets),
    getMintInfo: () => fakeMintInfo(),
    loadMint: args.loadMint ?? (() => Promise.reject(new TypeError("offline"))),
    checkProofsStates:
      args.checkProofsStates ?? answerProofStates(args.stateOf),
    ...fakeReceiveSwap((_token, counter) => {
      receiveCounters.push(counter);
      return args.receive(counter);
    }),
    restore: (start, count) => {
      restoreCalls.push({ start, count });
      return args.restore
        ? args.restore()
        : Promise.reject(new Error("restore unavailable"));
    },
  });
  return { wallet, receiveCounters, restoreCalls };
};

interface HarnessOptions {
  /** The mint's wallet load; succeeds with the wallet by default. */
  load?: (
    mint: MintUrl,
  ) => Effect.Effect<LoadedWallet, MintUnreachable | MintRejected>;
  /** Shared with the test when its fake mint must change stored operations. */
  operationStore?: OperationStoreService;
}

const makeHarness = (
  wallet: LoadedWallet,
  { load, operationStore }: HarnessOptions = {},
) => {
  const inspector = recordingInspector();
  const layer = Receive.layerWithoutDependencies.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            get: load ?? (() => Effect.succeed(wallet)),
          }),
        ),
        inMemoryKeyValueStore,
        inMemoryProofStore,
        operationStore === undefined
          ? inMemoryOperationStore
          : Layer.succeed(OperationStore, operationStore),
        inspector.layer,
      ),
    ),
  );
  const run = <A, E>(
    program: Effect.Effect<
      A,
      E,
      Receive | ProofStore | OperationStore | KeyValueStore | WalletInstances
    >,
  ) => Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
  return { run, events: inspector.events };
};

const inventory = Effect.gen(function* () {
  return {
    proofs: yield* allProofs,
    operations: yield* (yield* OperationStore).loadAll,
  };
});

const receiveText = (text: string) =>
  Effect.flatMap(Receive, (receive) =>
    receive.receive(new ReceiveDraft({ text })),
  );

const receiveAndInspect = (text: string) =>
  Effect.gen(function* () {
    const kv = yield* KeyValueStore;
    const receipt = yield* Effect.result(receiveText(text));
    return {
      receipt,
      ...(yield* inventory),
      counter: yield* kv.get(counterKey),
    };
  });

describe("Receive.receive", () => {
  it("swaps deterministically, stores the proofs as balance, and closes the receive", async () => {
    const { wallet, receiveCounters } = makeWallet({
      receive: () => Promise.resolve(receivedProofs),
    });
    const operationStore = makeInMemoryOperationStore();
    const update = vi.spyOn(operationStore, "update");
    const { run, events } = makeHarness(wallet, { operationStore });

    const exit = await run(receiveAndInspect(sourceToken));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations, counter } = exit.value;

    assert(receipt._tag === "Success");
    expect(receipt.success.mint).toBe(mint);
    expect(receipt.success.unit).toBe("sat");
    expect(receipt.success.amount).toBe(5);
    expect(receipt.success.tokenText).not.toBe(sourceToken);
    expect(parseTokenText(receipt.success.tokenText)?.amount).toBe(5);

    expect(operations).toHaveLength(1);
    const transfer = operations[0];
    expect(transfer).toMatchObject({
      kind: "receive",
      status: "done",
      mint,
      unit: "sat",
      amount: 6,
      tokenText: sourceToken,
      error: null,
    });
    expect(update).toHaveBeenCalledWith(transfer?.id, {
      status: "done",
      error: null,
      receivedAt: expect.any(Number),
    });
    expect(receipt.success.operationId).toBe(transfer?.id);

    // The fresh proofs are balance owned by nobody: the receive is closed.
    expect(secretsOf(proofs)).toEqual(["rcv-a", "rcv-b"]);
    expect(proofs.every((p) => p.state === "available")).toBe(true);
    expect(proofs.every((p) => p.operationId === null)).toBe(true);

    expect(receiveCounters).toEqual([1]);
    expect(counter).toBe("3");

    expect(events.map((event) => event._tag)).toEqual([
      "OperationChanged",
      "CounterAdvanced",
      "ProofsChanged",
      "OperationChanged",
      "OperationSucceeded",
    ]);
    expect(events[0]).toMatchObject({
      kind: "receive",
      from: null,
      to: "pending",
      reason: "receive",
    });
    expect(events[1]).toMatchObject({ from: 1, to: 3, reason: "used" });
    expect(events[2]).toMatchObject({
      mint,
      from: null,
      to: "available",
      count: 2,
      amount: 5,
      operationId: null,
      reason: "receive",
    });
    expect(events[3]).toMatchObject({
      from: "pending",
      to: "done",
      reason: "receive",
    });
    expect(events[4]).toMatchObject({
      name: "receive.receive",
      params: {},
      result: { operationId: transfer?.id, mint, unit: "sat", amount: 5 },
    });
    // No key material: neither token text nor proof secrets in any event.
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("cashu");
    expect(serialized).not.toContain("rcv-a");
    expect(serialized).not.toContain("src-a");
  });

  it("refuses a token the mint's input fee would consume, before calling the mint", async () => {
    // 100 ppk: swapping one proof costs 1 sat, so a 1-sat token nets nothing.
    const { wallet, receiveCounters } = makeWallet({
      keysets: [new Keyset(KEYSET_HEX, "sat", true, 100)],
      receive: () => Promise.reject(new Error("must not be called")),
    });
    const { run } = makeHarness(wallet);
    const dust = getEncodedToken({
      mint,
      unit: "sat",
      proofs: [proof(1, "dust")],
    });

    const exit = await run(receiveAndInspect(dust));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "AmountConsumedByFee",
      mint,
      amount: 1,
      fee: 1,
    });
    expect(exit.value.proofs).toEqual([]);
    expect(exit.value.operations).toEqual([]);
    expect(receiveCounters).toEqual([]);
  });

  it("charges the fee per proof and lets a token through that nets something", async () => {
    // Two proofs at 100 ppk cost 1 sat together; the token is worth 2.
    const { wallet, receiveCounters } = makeWallet({
      keysets: [new Keyset(KEYSET_HEX, "sat", true, 100)],
      receive: () => Promise.resolve([proof(1, "rcv")]),
    });
    const { run } = makeHarness(wallet);
    const token = getEncodedToken({
      mint,
      unit: "sat",
      proofs: [proof(1, "a"), proof(1, "b")],
    });

    const exit = await run(receiveAndInspect(token));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Success");
    expect(exit.value.receipt.success.amount).toBe(1);
    expect(receiveCounters).toHaveLength(1);
  });

  it("dedupes a second receive of the same token text", async () => {
    const { wallet, receiveCounters } = makeWallet({
      receive: () => Promise.resolve(receivedProofs),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        const first = yield* receiveText(sourceToken);
        const second = yield* Effect.flip(receiveText(sourceToken));
        return { first, second, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.second).toMatchObject({
      _tag: "TokenAlreadyKnown",
      operationId: exit.value.first.operationId,
    });
    expect(exit.value.operations).toHaveLength(1);
    expect(exit.value.proofs).toHaveLength(2);
    expect(receiveCounters).toEqual([1]);
  });

  it("dedupes a token whose proofs a send handed out, naming that send", async () => {
    const { wallet, receiveCounters } = makeWallet({
      receive: () => Promise.resolve(receivedProofs),
    });
    const { run } = makeHarness(wallet);
    const otherText = TokenText.make(
      getEncodedToken({ mint, unit: "sat", proofs: [proof(6, "elsewhere")] }),
    );

    const exit = await run(
      Effect.gen(function* () {
        const send = yield* seedTransfer("send", "issued", mint, otherText, 6);
        yield* seedProofs(mint, [sourceProofs[0]], "handedOut", send.id);
        const result = yield* Effect.flip(receiveText(sourceToken));
        return { send, result, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.result).toMatchObject({
      _tag: "TokenAlreadyKnown",
      operationId: exit.value.send.id,
    });
    expect(exit.value.operations).toHaveLength(1);
    expect(exit.value.proofs).toHaveLength(1);
    expect(receiveCounters).toEqual([]);
  });

  it("refuses a token the mint already reports spent and records nothing", async () => {
    const { wallet, receiveCounters } = makeWallet({
      stateOf: (secret) => (secret === "src-a" ? "SPENT" : "UNSPENT"),
      receive: () => Promise.reject(new Error("must not be called")),
    });
    const { run, events } = makeHarness(wallet);

    const exit = await run(receiveAndInspect(sourceToken));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toMatchObject({
      _tag: "TokenAlreadySpent",
      mint,
    });
    expect(exit.value.operations).toEqual([]);
    expect(exit.value.proofs).toEqual([]);
    expect(receiveCounters).toEqual([]);
    expect(events.map((event) => event._tag)).toEqual(["OperationFailed"]);
  });

  it.each([
    [
      "answers PENDING",
      answerProofStates((secret) => (secret === "src-a" ? "PENDING" : "SPENT")),
    ],
    [
      "answers for only some proofs",
      (proofs: Parameters<LoadedWallet["checkProofsStates"]>[0]) =>
        answerProofStates(() => "SPENT")(proofs.slice(1)),
    ],
  ] as const)(
    "defers, writing nothing under the id of another device's unsynced done receive, when the mint %s",
    async (_, checkProofsStates) => {
      // The restored device has not synced the other device's receive yet;
      // a row it wrote for the text would take the same id and sync over it.
      const elsewhere = await Effect.runPromise(
        seedTransfer("receive", "done", mint, sourceToken, 6).pipe(
          Effect.provideService(OperationStore, makeInMemoryOperationStore()),
        ),
      );
      const { wallet, receiveCounters } = makeWallet({
        checkProofsStates,
        receive: () =>
          Promise.reject(new MintOperationError(11001, "Token already spent.")),
      });
      const { run, events } = makeHarness(wallet);

      const exit = await run(receiveAndInspect(sourceToken));
      assert(Exit.isSuccess(exit));
      assert(exit.value.receipt._tag === "Failure");
      const deferred = exit.value.receipt.failure;
      assert(deferred._tag === "ReceiveDeferred");
      expect(deferred).toMatchObject({ mint, amount: 6 });
      expect(deferred.operationId).not.toBe(elsewhere.id);
      expect(exit.value.operations).toEqual([
        expect.objectContaining({
          id: deferred.operationId,
          kind: "deferredReceive",
          status: "pending",
          tokenText: sourceToken,
          amount: 6,
        }),
      ]);
      expect(receiveCounters).toEqual([]);
      expect(
        events.filter((event) => event._tag === "OperationChanged"),
      ).toEqual([
        expect.objectContaining({
          kind: "deferredReceive",
          from: null,
          to: "pending",
          reason: "deferred-receive",
        }),
      ]);
    },
  );

  describe("a v4 token whose short v2 keyset id the cached keysets lack", () => {
    const v2KeysetId =
      "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104";
    const v2Token = TokenText.make(
      getEncodedToken({
        mint,
        unit: "sat",
        proofs: sourceProofs.map((source) => ({ ...source, id: v2KeysetId })),
      }),
    );

    it("fails TokenParseFailed, writing nothing over another device's unsynced done receive, when the refreshed keysets do not resolve it", async () => {
      const elsewhere = await Effect.runPromise(
        seedTransfer("receive", "done", mint, v2Token, 6).pipe(
          Effect.provideService(OperationStore, makeInMemoryOperationStore()),
        ),
      );
      let refreshes = 0;
      let stateChecks = 0;
      const { wallet, receiveCounters } = makeWallet({
        loadMint: () => {
          refreshes += 1;
          return Promise.resolve();
        },
        checkProofsStates: (proofs) => {
          stateChecks += 1;
          return answerProofStates(() => "SPENT")(proofs);
        },
        receive: () =>
          Promise.reject(new MintOperationError(11001, "Token already spent.")),
      });
      const { run, events } = makeHarness(wallet);

      const exit = await run(receiveAndInspect(v2Token));
      assert(Exit.isSuccess(exit));
      assert(exit.value.receipt._tag === "Failure");
      expect(exit.value.receipt.failure).toMatchObject({
        _tag: "TokenParseFailed",
        reason: "undecodable",
      });
      expect(
        exit.value.operations.map((operation) => operation.id),
      ).not.toContain(elsewhere.id);
      expect(exit.value.operations).toEqual([]);
      expect(refreshes).toBe(1);
      expect(stateChecks).toBe(0);
      expect(receiveCounters).toEqual([]);
      expect(
        events.filter((event) => event._tag === "OperationChanged"),
      ).toEqual([]);
    });

    it("refreshes the mint's keysets, then asks the mint before it swaps", async () => {
      const keysets: Keyset[] = [];
      let stateChecks = 0;
      const { wallet, receiveCounters } = makeWallet({
        keysets,
        loadMint: () => {
          keysets.push(new Keyset(v2KeysetId, "sat", true, 0));
          return Promise.resolve();
        },
        checkProofsStates: (proofs) => {
          stateChecks += 1;
          return answerProofStates()(proofs);
        },
        receive: () => Promise.resolve(receivedProofs),
      });
      const { run } = makeHarness(wallet);

      const exit = await run(receiveAndInspect(v2Token));
      assert(Exit.isSuccess(exit));
      expect(exit.value.receipt._tag).toBe("Success");
      expect(stateChecks).toBe(1);
      expect(receiveCounters).toEqual([1]);
    });
  });

  it("stops when another device's receive of the text synced in while the mint answered", async () => {
    const operationStore = makeInMemoryOperationStore();
    const { wallet, receiveCounters } = makeWallet({
      checkProofsStates: (proofs) =>
        Effect.runPromise(
          seedTransfer("receive", "done", mint, sourceToken, 6).pipe(
            Effect.provideService(OperationStore, operationStore),
            Effect.andThen(Effect.promise(() => answerProofStates()(proofs))),
          ),
        ),
      receive: () => Promise.reject(new Error("must not be called")),
    });
    const { run, events } = makeHarness(wallet, { operationStore });

    const exit = await run(receiveAndInspect(sourceToken));
    assert(Exit.isSuccess(exit));
    const { receipt, operations } = exit.value;
    assert(receipt._tag === "Failure");
    expect(operations).toEqual([
      expect.objectContaining({ status: "done", error: null }),
    ]);
    expect(receipt.failure).toMatchObject({
      _tag: "TokenAlreadyKnown",
      operationId: operations[0]?.id,
    });
    expect(receiveCounters).toEqual([]);
    expect(events.filter((event) => event._tag === "OperationChanged")).toEqual(
      [],
    );
  });

  describe("a token signed by a rotated-out keyset", () => {
    const retiredKeysetHex = "00b4ec1f98541dfb";
    const retiredToken = getEncodedToken({
      mint,
      unit: "sat",
      proofs: [{ ...proof(4, "old-a"), id: retiredKeysetHex }],
    });
    const walletWithRetiredKeyset = (
      ensureKeysetKeys: LoadedWallet["keyChain"]["ensureKeysetKeys"],
      receive: () => Promise<Proof[]>,
    ) => {
      const keysets = [
        new Keyset(KEYSET_HEX, "sat", true, 0),
        new Keyset(retiredKeysetHex, "sat", false, 0),
      ];
      const { wallet, receiveCounters } = makeWallet({ keysets, receive });
      return {
        wallet: {
          ...wallet,
          keyChain: { getKeysets: () => keysets, ensureKeysetKeys },
        },
        receiveCounters,
      };
    };

    it("loads that keyset's keys before the swap checks its proofs", async () => {
      const loaded = new Set<string>();
      const { wallet } = walletWithRetiredKeyset(
        (id) => {
          loaded.add(id);
          return Promise.resolve(new Keyset(id, "sat", id === KEYSET_HEX, 0));
        },
        () =>
          loaded.has(retiredKeysetHex)
            ? Promise.resolve([proof(4, "fresh-a")])
            : Promise.reject(
                new Error(
                  `Undefined key for amount 4 in keyset ${retiredKeysetHex}`,
                ),
              ),
      );
      const { run } = makeHarness(wallet);

      const exit = await run(receiveAndInspect(retiredToken));
      assert(Exit.isSuccess(exit));
      expect(exit.value.receipt._tag).toBe("Success");
      expect(secretsOf(exit.value.proofs)).toEqual(["fresh-a"]);
    });
  });

  it("fails, without deferring, a token whose mint presents another mint's keyset", async () => {
    const { wallet } = makeWallet({
      receive: () => Promise.reject(new Error("must not be called")),
    });
    const { run } = makeHarness(wallet, {
      load: () => Effect.fail(keysetOfAnotherMint),
    });

    const exit = await run(receiveAndInspect(sourceToken));
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure).toEqual(keysetOfAnotherMint);
    expect(exit.value.operations).toEqual([]);
  });

  it("retries a failed receive when the same text is pasted again", async () => {
    let attempts = 0;
    const { wallet, receiveCounters } = makeWallet({
      receive: () => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new TypeError("fetch failed"))
          : Promise.resolve(receivedProofs);
      },
    });
    const { run, events } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        const first = yield* Effect.flip(receiveText(sourceToken));
        const second = yield* receiveText(sourceToken);
        return { first, second, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.first._tag).toBe("MintUnreachable");
    expect(exit.value.second.amount).toBe(5);
    // One transfer for the text: the retry lands on the same operation.
    expect(exit.value.operations).toHaveLength(1);
    expect(exit.value.operations[0]).toMatchObject({
      id: exit.value.second.operationId,
      status: "done",
      error: null,
    });
    expect(secretsOf(exit.value.proofs)).toEqual(["rcv-a", "rcv-b"]);
    // The failed attempt's slots stay burned; the retry swaps past them.
    expect(receiveCounters).toEqual([1, 3]);
    expect(
      events
        .filter((event) => event._tag === "OperationChanged")
        .map((event) => [event.from, event.to]),
    ).toEqual([
      [null, "pending"],
      ["pending", "failed"],
      ["failed", "pending"],
      ["pending", "done"],
    ]);
  });

  it("receives once on a fresh device with an older device's synced multi-output receive", async () => {
    const seed = new Uint8Array(64);
    const secretAt = (keyset: string, slot: number) =>
      bytesToHex(deriveSecretAndBlindingFactor(seed, keyset, slot).secret);
    const { wallet, receiveCounters } = makeWallet({
      receive: (counter) =>
        counter <= 50_000
          ? Promise.reject(outputsAlreadySigned())
          : Promise.resolve(receivedProofs),
    });
    const probe = vi.fn(async (start: number, count: number) =>
      start > 50_000 ? null : Math.min(start + count - 1, 50_000),
    );
    const { run } = makeHarness({
      ...wallet,
      secretAt,
      probeLastSignedCounter: probe,
    });
    const exit = await run(
      Effect.gen(function* () {
        const old = yield* seedTransfer(
          "receive",
          "done",
          mint,
          TokenText.make(
            getEncodedToken({ mint, unit: "sat", proofs: [proof(8, "old")] }),
          ),
          8,
        );
        yield* (yield* OperationStore).update(old.id, {
          keysetId: KeysetId.make(KEYSET_HEX),
          counter: 49_998,
        });
        yield* seedProofs(
          mint,
          [4, 2, 1].map((amount, index) =>
            proof(amount, secretAt(KEYSET_HEX, 49_998 + index)),
          ),
          "spent",
        );
        return yield* receiveAndInspect(sourceToken);
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(receiveCounters).toEqual([49_999, 50_001]);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(exit.value.receipt._tag).toBe("Success");
    expect(exit.value.counter).toBe("50003");
  });

  it("recovers a stale counter via NUT-09 restore", async () => {
    const { wallet, receiveCounters, restoreCalls } = makeWallet({
      receive: (counter) =>
        counter < 40
          ? Promise.reject(outputsAlreadySigned())
          : Promise.resolve(receivedProofs),
      restore: () =>
        Promise.resolve({ proofs: [], lastCounterWithSignature: 39 }),
    });
    const { run, events } = makeHarness(wallet);

    const exit = await run(receiveAndInspect(sourceToken));
    assert(Exit.isSuccess(exit));
    expect(exit.value.receipt._tag).toBe("Success");
    expect(receiveCounters).toEqual([1, 40]);
    expect(restoreCalls).toEqual([{ start: 1, count: 100 }]);
    expect(exit.value.counter).toBe("42");

    const counterEvents = events.filter(
      (event) => event._tag === "CounterAdvanced",
    );
    expect(counterEvents).toEqual([
      expect.objectContaining({ from: 1, to: 3, reason: "used" }),
      expect.objectContaining({
        from: 3,
        to: 40,
        reason: "collision-recovery",
      }),
      expect.objectContaining({ from: 40, to: 42, reason: "used" }),
    ]);
  });

  it("keeps a second receive of the text out while a slow swap outlasts the counter lease", async () => {
    let spent = false;
    let answerFirstSwap = () => {};
    const firstSwapAnswered = new Promise<void>((resolve) => {
      answerFirstSwap = resolve;
    });
    const { wallet, receiveCounters } = makeWallet({
      receive: async () => {
        if (receiveCounters.length === 1) await firstSwapAnswered;
        if (spent) throw new MintOperationError(11001, "Token already spent.");
        spent = true;
        return receivedProofs;
      },
    });
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        yield* TestClock.setTime(1_700_000_000_000);
        const receipts = yield* runOnTestClock(
          Effect.all(
            [
              Effect.result(receiveText(sourceToken)),
              Effect.delay(
                Effect.result(receiveText(sourceToken)),
                "16 seconds",
              ),
              Effect.delay(Effect.sync(answerFirstSwap), "17 seconds"),
            ],
            { concurrency: "unbounded" },
          ),
          "1 second",
        );
        return { receipts, ...(yield* inventory) };
      }).pipe(Effect.provide(TestClock.layer())),
    );
    assert(Exit.isSuccess(exit));
    const {
      receipts: [first, second],
      operations,
    } = exit.value;
    expect(first._tag).toBe("Success");
    assert(second._tag === "Failure");
    expect(second.failure._tag).toBe("TokenAlreadyKnown");
    expect(receiveCounters).toHaveLength(1);
    expect(operations).toEqual([
      expect.objectContaining({ kind: "receive", status: "done" }),
    ]);
  });
});

/** A receive a reload cut short after its swap attempt at slot 1 left. */
const seedInterruptedReceive = Effect.gen(function* () {
  const transfer = yield* seedTransfer(
    "receive",
    "pending",
    mint,
    sourceToken,
    6,
  );
  yield* (yield* OperationStore).update(transfer.id, {
    keysetId: KeysetId.make(KEYSET_HEX),
    counter: 1,
  });
  yield* (yield* KeyValueStore).set(counterKey, "3");
  return transfer;
});

/** The mint after it swapped the source token. */
const sourceSpent = (secret: string): ProofStateName =>
  secret.startsWith("src-") ? "SPENT" : "UNSPENT";

describe("Receive.receive of an unfinished receive", () => {
  it("finishes a pending receive from the outputs the mint already signed, asking about its inputs once", async () => {
    const checked: string[][] = [];
    const { wallet, receiveCounters, restoreCalls } = makeWallet({
      receive: () => Promise.reject(new Error("must not be called")),
      restore: () => Promise.resolve({ proofs: receivedProofs }),
      checkProofsStates: (proofs) => {
        checked.push(proofs.map((entry) => entry.secret ?? ""));
        return answerProofStates(sourceSpent)(proofs);
      },
    });
    const operationStore = makeInMemoryOperationStore();
    const update = vi.spyOn(operationStore, "update");
    const { run } = makeHarness(wallet, { operationStore });

    const exit = await run(
      Effect.gen(function* () {
        const transfer = yield* seedInterruptedReceive;
        return { transfer, ...(yield* receiveAndInspect(sourceToken)) };
      }),
    );
    assert(Exit.isSuccess(exit));
    const { transfer, receipt, proofs, operations, counter } = exit.value;
    assert(receipt._tag === "Success");
    expect(receipt.success).toMatchObject({
      operationId: transfer.id,
      amount: 5,
    });
    expect(restoreCalls).toEqual([{ start: 1, count: 2 }]);
    expect(receiveCounters).toEqual([]);
    expect(checked).toEqual([
      ["src-a", "src-b"],
      ["rcv-a", "rcv-b"],
    ]);
    expect(secretsOf(proofs)).toEqual(["rcv-a", "rcv-b"]);
    expect(operations).toEqual([
      expect.objectContaining({ id: transfer.id, status: "done" }),
    ]);
    expect(update).toHaveBeenCalledWith(transfer.id, {
      status: "done",
      error: null,
      receivedAt: expect.any(Number),
    });
    expect(counter).toBe("3");
  });

  it("swaps again when the recorded slot holds another token's outputs", async () => {
    const otherOutputs = [proof(4, "other-a"), proof(1, "other-b")];
    const { wallet, receiveCounters } = makeWallet({
      receive: () => Promise.resolve(receivedProofs),
      restore: () => Promise.resolve({ proofs: otherOutputs }),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        yield* seedInterruptedReceive;
        return yield* receiveAndInspect(sourceToken);
      }),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Success");
    expect(receiveCounters).toEqual([3]);
    expect(secretsOf(exit.value.proofs)).toEqual(["rcv-a", "rcv-b"]);
  });

  it("recovers a swap whose response was lost on the next receive of the text", async () => {
    let swapped = false;
    const { wallet, receiveCounters, restoreCalls } = makeWallet({
      receive: () => {
        swapped = true;
        return Promise.reject(new TypeError("fetch failed"));
      },
      restore: () => Promise.resolve({ proofs: receivedProofs }),
      stateOf: (secret) => (swapped ? sourceSpent(secret) : "UNSPENT"),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        const lost = yield* Effect.flip(receiveText(sourceToken));
        return { lost, ...(yield* receiveAndInspect(sourceToken)) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.lost._tag).toBe("MintUnreachable");
    assert(exit.value.receipt._tag === "Success");
    expect(exit.value.receipt.success.amount).toBe(5);
    expect(receiveCounters).toEqual([1]);
    expect(restoreCalls).toEqual([{ start: 1, count: 2 }]);
    expect(exit.value.operations[0]?.status).toBe("done");
  });

  it("leaves an interrupted receive as it stood when its slot holds nothing and the token is spent", async () => {
    // Another device received the token at a slot this row never recorded.
    const { wallet, receiveCounters, restoreCalls } = makeWallet({
      receive: () => Promise.reject(new Error("must not be called")),
      restore: () => Promise.resolve({ proofs: [] }),
      stateOf: sourceSpent,
    });
    const { run, events } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        yield* seedInterruptedReceive;
        return yield* receiveAndInspect(sourceToken);
      }),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure._tag).toBe("TokenAlreadySpent");
    expect(restoreCalls).toEqual([{ start: 1, count: 2 }]);
    expect(receiveCounters).toEqual([]);
    expect(exit.value.operations).toEqual([
      expect.objectContaining({ status: "pending", error: null, counter: 1 }),
    ]);
    expect(events.filter((event) => event._tag === "OperationChanged")).toEqual(
      [],
    );
  });

  it("leaves the receive as it stood when the mint leaves a restored proof's state unanswered", async () => {
    const { wallet, receiveCounters } = makeWallet({
      receive: () => Promise.reject(new Error("must not be called")),
      restore: () => Promise.resolve({ proofs: receivedProofs }),
      stateOf: (secret) =>
        secret === "rcv-b" ? "PENDING" : sourceSpent(secret),
    });
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        yield* seedInterruptedReceive;
        return yield* receiveAndInspect(sourceToken);
      }),
    );
    assert(Exit.isSuccess(exit));
    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure._tag).toBe("MintUnreachable");
    expect(receiveCounters).toEqual([]);
    expect(exit.value.proofs).toEqual([]);
    expect(exit.value.operations[0]).toMatchObject({
      status: "pending",
      counter: 1,
    });
  });
});

describe("Receive.resumeDeferred", () => {
  const resumeDeferred = Effect.flatMap(Receive, (receive) =>
    receive.resumeDeferred(),
  );

  /** A mint whose state check fails until `reachable.now` is set. */
  const flakyMint = (stateOf?: (secret: string) => ProofStateName) => {
    const reachable = { now: false };
    let stateChecks = 0;
    const answer = answerProofStates(stateOf);
    const harness = makeWallet({
      checkProofsStates: (proofs) => {
        stateChecks += 1;
        return reachable.now
          ? answer(proofs)
          : Promise.reject(new TypeError("fetch failed"));
      },
      receive: () => Promise.resolve(receivedProofs),
    });
    return { ...harness, reachable, stateChecks: () => stateChecks };
  };

  it("leaves a deferred token untouched while its issuer is not trusted", async () => {
    const { wallet, reachable, stateChecks } = flakyMint();
    const { run } = makeHarness(wallet);
    const exit = await run(
      Effect.gen(function* () {
        yield* Effect.flip(receiveText(sourceToken));
        reachable.now = true;
        const before = stateChecks();
        const results = yield* (yield* Receive).resumeDeferred({
          allowMint: () => false,
        });
        return {
          results,
          checks: stateChecks() - before,
          ...(yield* inventory),
        };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.results).toEqual([]);
    expect(exit.value.checks).toBe(0);
    expect(exit.value.operations).toMatchObject([
      { kind: "deferredReceive", status: "pending" },
    ]);
  });

  it("reports each result as it settles, and a defect in the report ends nothing", async () => {
    const { wallet, reachable } = flakyMint();
    const { run } = makeHarness(wallet);
    const exit = await run(
      Effect.gen(function* () {
        yield* Effect.flip(receiveText(sourceToken));
        reachable.now = true;
        const reported: DeferredReceiveResult[] = [];
        const results = yield* (yield* Receive).resumeDeferred({
          onResult: (result) =>
            Effect.sync(() => {
              reported.push(result);
              throw new Error("history is down");
            }),
        });
        return { reported, results };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.results).toMatchObject([{ status: "received" }]);
    expect(exit.value.reported).toEqual(exit.value.results);
  });

  it("receives a deferred token once its mint answers, and closes the deferral", async () => {
    const { wallet, reachable } = flakyMint();
    const { run, events } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        const deferred = yield* Effect.flip(receiveText(sourceToken));
        reachable.now = true;
        return {
          deferred,
          results: yield* resumeDeferred,
          ...(yield* inventory),
        };
      }),
    );
    assert(Exit.isSuccess(exit));
    const { deferred, results, operations, proofs } = exit.value;
    assert(deferred._tag === "ReceiveDeferred");
    expect(results).toHaveLength(1);
    const [result] = results;
    expect(result).toMatchObject({
      operationId: deferred.operationId,
      tokenText: sourceToken,
      status: "received",
      amount: 6,
    });
    const receive = operations.find(
      (operation) => operation.kind === "receive",
    );
    expect(result?.receipt).toMatchObject({
      operationId: receive?.id,
      amount: 5,
    });
    expect(receive).toMatchObject({ status: "done", tokenText: sourceToken });
    expect(
      operations.find((operation) => operation.id === deferred.operationId),
    ).toMatchObject({ kind: "deferredReceive", status: "done" });
    expect(secretsOf(proofs)).toEqual(["rcv-a", "rcv-b"]);

    const summary = events.at(-1);
    assert(summary?._tag === "OperationSucceeded");
    expect(summary.name).toBe("receive.resumeDeferred");
    // Inspector rows never carry token text.
    expect(JSON.stringify(events)).not.toContain(sourceToken);
    expect(
      events
        .filter((event) => event._tag === "OperationChanged")
        .map((event) => [event.kind, event.from, event.to]),
    ).toEqual([
      ["deferredReceive", null, "pending"],
      ["receive", null, "pending"],
      ["deferredReceive", "pending", "done"],
      ["receive", "pending", "done"],
    ]);
  });

  it("closes a deferral whose token the mint reports spent, without a receive", async () => {
    const { wallet, reachable } = flakyMint(() => "SPENT");
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        yield* Effect.flip(receiveText(sourceToken));
        reachable.now = true;
        return { results: yield* resumeDeferred, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.results.map((result) => result.status)).toEqual([
      "closed",
    ]);
    expect(exit.value.operations).toHaveLength(1);
    const [closed] = exit.value.operations;
    expect(closed).toMatchObject({ kind: "deferredReceive", status: "failed" });
    expect(JSON.parse(closed?.error ?? "")).toMatchObject({
      _tag: "TokenAlreadySpent",
    });
    expect(exit.value.proofs).toEqual([]);
  });

  it("closes a deferral another device already received, leaving its receive alone", async () => {
    const { wallet } = flakyMint();
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        yield* Effect.flip(receiveText(sourceToken));
        // The other device's `done` receive arrives through sync.
        yield* seedTransfer("receive", "done", mint, sourceToken, 6);
        return { results: yield* resumeDeferred, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.results.map((result) => result.status)).toEqual([
      "closed",
    ]);
    expect(
      exit.value.operations.map((operation) => [
        operation.kind,
        operation.status,
      ]),
    ).toEqual([
      ["deferredReceive", "done"],
      ["receive", "done"],
    ]);
  });

  it("records the token once when two passes run at the same time", async () => {
    const { wallet, reachable, receiveCounters } = flakyMint();
    const { run } = makeHarness(wallet);

    const exit = await run(
      Effect.gen(function* () {
        yield* Effect.flip(receiveText(sourceToken));
        reachable.now = true;
        const passes = yield* Effect.all([resumeDeferred, resumeDeferred], {
          concurrency: "unbounded",
        });
        return { passes, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.passes.flat().map((result) => result.status)).toEqual(
      expect.arrayContaining(["received", "closed"]),
    );
    expect(receiveCounters).toEqual([1]);
    expect(
      exit.value.operations.map((operation) => [
        operation.kind,
        operation.status,
      ]),
    ).toEqual([
      ["deferredReceive", "done"],
      ["receive", "done"],
    ]);
  });
});

describe("Receive.receive of a text whose deferral was closed", () => {
  const receiveAutomatically = (text: string) =>
    Effect.flatMap(Receive, (receive) =>
      receive.receive(new ReceiveDraft({ text, automatic: true })),
    );

  /** A mint whose wallet load fails as unreachable until `up.now` is set. */
  const mintComingBack = () => {
    const { wallet, receiveCounters } = makeWallet({
      receive: () => Promise.resolve(receivedProofs),
    });
    const up = { now: false };
    const harness = makeHarness(wallet, {
      load: () =>
        up.now
          ? Effect.succeed(wallet)
          : Effect.fail(new MintUnreachable({ mint, detail: "fetch failed" })),
    });
    return { ...harness, up, receiveCounters };
  };

  const kindsAndStatuses = (operations: ReadonlyArray<StoredOperation>) =>
    operations.map((operation) => [operation.kind, operation.status]);

  it.each(["done", "failed"] as const)(
    "never lets a replayed message take back a token whose deferral another device closed %s",
    async (status) => {
      const { run, up, receiveCounters } = mintComingBack();

      const exit = await run(
        Effect.gen(function* () {
          // The other device's discard has synced in.
          const closed = yield* seedTransfer(
            "deferredReceive",
            status,
            mint,
            sourceToken,
            6,
          );
          const whileDown = yield* Effect.flip(
            receiveAutomatically(sourceToken),
          );
          up.now = true;
          const whileUp = yield* Effect.flip(receiveAutomatically(sourceToken));
          return { closed, whileDown, whileUp, ...(yield* inventory) };
        }),
      );
      assert(Exit.isSuccess(exit));
      const { closed, whileDown, whileUp, operations, proofs } = exit.value;
      for (const error of [whileDown, whileUp]) {
        expect(error).toMatchObject({
          _tag: "TokenAlreadyKnown",
          operationId: closed.id,
        });
      }
      expect(kindsAndStatuses(operations)).toEqual([
        ["deferredReceive", status],
      ]);
      expect(proofs).toEqual([]);
      expect(receiveCounters).toEqual([]);
    },
  );

  it("takes a discarded token in again when the user receives it", async () => {
    const { run, up } = mintComingBack();

    const exit = await run(
      Effect.gen(function* () {
        const closed = yield* seedTransfer(
          "deferredReceive",
          "done",
          mint,
          sourceToken,
          6,
        );
        const whileDown = yield* Effect.flip(receiveText(sourceToken));
        const reopened = kindsAndStatuses((yield* inventory).operations);
        up.now = true;
        const receipt = yield* receiveText(sourceToken);
        return { closed, whileDown, reopened, receipt, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    const { closed, whileDown, reopened, receipt, operations, proofs } =
      exit.value;
    expect(whileDown).toMatchObject({
      _tag: "ReceiveDeferred",
      operationId: closed.id,
    });
    expect(reopened).toEqual([["deferredReceive", "pending"]]);
    expect(receipt.amount).toBe(5);
    expect(kindsAndStatuses(operations)).toEqual([
      ["deferredReceive", "done"],
      ["receive", "done"],
    ]);
    expect(secretsOf(proofs)).toEqual(["rcv-a", "rcv-b"]);
  });
});

describe("Receive.receive of a P2PK-locked token", () => {
  // Secret key 1: its pubkey is the generator point.
  const ownerKey = P2pkUnlockingKey.make("0".repeat(63) + "1");
  const otherKey = P2pkUnlockingKey.make("0".repeat(63) + "2");
  const lockedToken = TokenText.make(
    getEncodedToken({
      mint,
      unit: "sat",
      proofs: [
        { ...proof(4, ""), secret: createP2PKsecret(p2pkPubkeyOf(ownerKey)) },
        { ...proof(2, ""), secret: createP2PKsecret(p2pkPubkeyOf(ownerKey)) },
      ],
    }),
  );
  const lockedWallet = () => {
    const configs: Array<string | undefined> = [];
    const swap = fakeReceiveSwap(() => Promise.resolve(receivedProofs));
    const wallet = fakeWallet({
      checkProofsStates: answerProofStates(),
      ...swap,
      completeSwap: (preview, privkey) => {
        configs.push(privkey);
        return swap.completeSwap(preview);
      },
    });
    return { wallet, configs };
  };
  const receiveLocked = (unlockingKey?: P2pkUnlockingKey) =>
    Effect.gen(function* () {
      const receive = yield* Receive;
      const receipt = yield* Effect.result(
        receive.receive(new ReceiveDraft({ text: lockedToken }), {
          unlockingKey,
        }),
      );
      return { receipt, ...(yield* inventory) };
    });

  it("refuses the token without a key, before writing or asking the mint", async () => {
    const { wallet, configs } = lockedWallet();
    const exit = await makeHarness(wallet).run(receiveLocked());
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations } = exit.value;

    assert(receipt._tag === "Failure");
    assert(receipt.failure._tag === "TokenLocked");
    expect(receipt.failure.pubkeys).toEqual([p2pkPubkeyOf(ownerKey)]);
    expect(configs).toEqual([]);
    expect(proofs).toEqual([]);
    expect(operations).toEqual([]);
  });

  it("refuses a key the proofs are not locked to", async () => {
    const { wallet, configs } = lockedWallet();
    const exit = await makeHarness(wallet).run(receiveLocked(otherKey));
    assert(Exit.isSuccess(exit));

    assert(exit.value.receipt._tag === "Failure");
    expect(exit.value.receipt.failure._tag).toBe("TokenLocked");
    expect(configs).toEqual([]);
  });

  it("signs the inputs with the key and stores plain proofs as balance", async () => {
    const { wallet, configs } = lockedWallet();
    const exit = await makeHarness(wallet).run(receiveLocked(ownerKey));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations } = exit.value;

    assert(receipt._tag === "Success");
    expect(configs).toEqual([ownerKey]);
    expect(secretsOf(proofs)).toEqual(["rcv-a", "rcv-b"]);
    expect(proofs.every((p) => p.state === "available")).toBe(true);
    expect(operations.map((op) => [op.kind, op.status])).toEqual([
      ["receive", "done"],
    ]);
  });
});

describe("Receive.receive of a NUT-18 payment payload", () => {
  it("receives the raw {id, mint, unit, proofs} JSON a third-party wallet sends", async () => {
    const payload = JSON.stringify({
      id: "pay-1",
      mint,
      unit: "sat",
      proofs: sourceProofs.map((source) => ({
        id: source.id,
        amount: source.amount.toNumber(),
        secret: source.secret,
        C: source.C,
      })),
    });
    const { wallet } = makeWallet({
      receive: () => Promise.resolve(receivedProofs),
    });
    const exit = await makeHarness(wallet).run(receiveAndInspect(payload));
    assert(Exit.isSuccess(exit));
    const { receipt, proofs, operations } = exit.value;

    assert(receipt._tag === "Success");
    expect(receipt.success.amount).toBe(5);
    expect(secretsOf(proofs)).toEqual(["rcv-a", "rcv-b"]);
    expect(operations.map((op) => [op.kind, op.status, op.amount])).toEqual([
      ["receive", "done", 6],
    ]);
  });
});
