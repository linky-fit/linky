import type { Proof as CashuProof } from "@cashu/cashu-ts";
import {
  createP2PKsecret,
  getEncodedToken,
  MintOperationError,
} from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  MintRejected,
  MintUnreachable,
  TokenAlreadySpent,
} from "../domain/errors";
import {
  Amount,
  Bolt11Invoice,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  QuoteId,
  TokenText,
  UnixSeconds,
} from "../domain/primitives";
import { P2pkUnlockingKey, p2pkPubkeyOf } from "../domain/p2pk";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { inMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import { KeyValueStore } from "../ports/KeyValueStore";
import { inMemoryOperationStore } from "../ports/inMemoryOperationStore";
import { inMemoryProofStore } from "../ports/inMemoryProofStore";
import { NewOperation, OperationStore } from "../ports/OperationStore";
import type { OperationStatus, StoredOperation } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import type { ProofState, StoredProof } from "../ports/ProofStore";
import {
  answerProofStates,
  fakeReceiveSwap,
  fakeKeyChain,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import { runOnTestClock, settlePromises } from "../testing/clock";
import { recordingInspector } from "../testing/inspector";
import {
  allProofs,
  amountIn,
  proofsIn,
  secretsOf,
  seedProofs,
  seedTransfer,
} from "../testing/inventory";
import { Receive } from "../receive/Receive";
import { ReceiveDraft } from "../receive/domain";
import { ImportProofDraft, LegacyTokenRow } from "./domain";
import { Tokens } from "./Tokens";

const mint = MintUrl.make("https://mint.example");
const sat = CurrencyUnit.make("sat");

const tokenOf = (...proofs: ReadonlyArray<CashuProof>): TokenText =>
  TokenText.make(getEncodedToken({ mint, unit: "sat", proofs: [...proofs] }));

const proofsA = [proof(4, "sec-a1"), proof(2, "sec-a2")];
const tokenA = tokenOf(...proofsA);
const tokenB = tokenOf(proof(8, "sec-b1"));
/** What the mint hands back when a token is re-received (its input fee taken). */
const swappedProofs = [proof(4, "fresh-1"), proof(1, "fresh-2")];

const encodeSpent = Schema.encodeSync(Schema.fromJsonString(TokenAlreadySpent));
const encodeRejected = Schema.encodeSync(Schema.fromJsonString(MintRejected));
const rejected = encodeRejected(
  new MintRejected({ mint, code: 20003, detail: "keyset inactive" }),
);

interface HarnessArgs {
  receive?: (text: string) => Promise<CashuProof[]>;
  checkProofsStates?: LoadedWallet["checkProofsStates"];
  restore?: LoadedWallet["restore"];
}

const makeHarness = (args: HarnessArgs = {}) => {
  const inspector = recordingInspector();
  let receiveCalls = 0;
  const wallet = fakeWallet({
    keysetId: KEYSET_HEX,
    keyChain: fakeKeyChain(),
    checkProofsStates: args.checkProofsStates ?? answerProofStates(),
    ...(args.restore ? { restore: args.restore } : {}),
    ...fakeReceiveSwap((text) => {
      receiveCalls += 1;
      return (
        args.receive?.(text) ?? Promise.reject(new Error("not under test"))
      );
    }),
  });

  const layer = Tokens.layerWithoutDependencies.pipe(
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
        inMemoryProofStore,
        inMemoryOperationStore,
        inspector.layer,
      ),
    ),
  );

  const run = <A, E>(
    program: Effect.Effect<
      A,
      E,
      Tokens | ProofStore | OperationStore | KeyValueStore
    >,
  ) => Effect.runPromiseExit(program.pipe(Effect.provide(layer)));

  return { run, events: inspector.events, receiveCalls: () => receiveCalls };
};

const inventory = Effect.gen(function* () {
  return {
    proofs: yield* allProofs,
    operations: yield* (yield* OperationStore).loadAll,
  };
});

const stateOf = (
  proofs: ReadonlyArray<StoredProof>,
  secret: string,
): ProofState | undefined => proofs.find((p) => p.secret === secret)?.state;

const operationById = (
  operations: ReadonlyArray<StoredOperation>,
  id: OperationId,
): StoredOperation | undefined => operations.find((op) => op.id === id);

/** A quote-kind operation; transfers come from `seedTransfer`. */
const quoteOperation = (
  overrides: Partial<ConstructorParameters<typeof NewOperation>[0]>,
): NewOperation =>
  new NewOperation({
    kind: "melt",
    status: "pending",
    mint,
    unit: sat,
    keysetId: KeysetId.make(KEYSET_HEX),
    amount: Amount.make(5),
    feeReserve: NonNegativeAmount.make(1),
    inputsTotal: Amount.make(6),
    quoteId: QuoteId.make("quote-1"),
    invoice: Bolt11Invoice.make("lnbc50n1test"),
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    createdAt: UnixSeconds.make(1_700_000_000),
    tokenText: null,
    error: null,
    ...overrides,
  });

const seedOperation = (operation: NewOperation) =>
  Effect.flatMap(OperationStore, (store) => store.insert(operation));

describe("Tokens.balances", () => {
  it("sums only available proofs per mint; spendable is the largest single mint", async () => {
    const exit = await makeHarness().run(
      Effect.gen(function* () {
        yield* seedProofs("https://mint.one", [proof(4, "a"), proof(2, "b")]);
        yield* seedProofs("https://mint.two", [proof(5, "c")]);
        for (const state of [
          "held",
          "handedOut",
          "externalized",
          "spent",
        ] as const)
          yield* seedProofs("https://mint.one", [proof(64, state)], state);
        return yield* (yield* Tokens).balances;
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.total).toBe(11);
    expect(exit.value.spendable).toBe(6);
    expect(
      exit.value.perMint.map(({ mint: url, amount }) => [String(url), amount]),
    ).toEqual([
      ["https://mint.one", 6],
      ["https://mint.two", 5],
    ]);
  });
});

describe("Tokens.discardBalance", () => {
  it("only retires the confirmed available proofs at one mint", async () => {
    const { run, events } = makeHarness();
    const exit = await run(
      Effect.gen(function* () {
        const tokens = yield* Tokens;
        const available = yield* seedProofs(mint, proofsA);
        yield* seedProofs(mint, [proof(8, "reserved")], "held");
        yield* seedProofs(mint, [proof(2, "issued")], "handedOut");
        yield* seedProofs("https://other.example", [proof(16, "other")]);
        const ids = available.map(({ id }) => id);
        const isMint = (url: MintUrl) => url === mint;
        expect(yield* tokens.discardBalance(isMint, ids.slice(1))).toBe(false);
        expect((yield* tokens.balances).total).toBe(22);
        expect(yield* tokens.discardBalance(isMint, ids)).toBe(true);
        expect((yield* tokens.balances).total).toBe(16);
        return yield* allProofs;
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(secretsOf(proofsIn(exit.value, "spent"))).toEqual([
      "sec-a1",
      "sec-a2",
    ]);
    expect(stateOf(exit.value, "reserved")).toBe("held");
    expect(stateOf(exit.value, "issued")).toBe("handedOut");
    expect(JSON.stringify(events)).not.toContain("sec-a");
  });
});

const SEND_STATUSES: ReadonlyArray<OperationStatus> = [
  "issued",
  "pending",
  "externalized",
  "done",
  "returned",
];

const handedOutStateFor = (status: OperationStatus): ProofState =>
  status === "externalized"
    ? "externalized"
    : status === "done" || status === "returned"
      ? "spent"
      : "handedOut";

/**
 * One transition attempted from every send status, each over its own
 * transfer with one handed-out proof: the outcome is the status the
 * transfer ended in (with its proof's state), or the failure tag.
 */
const outcomesFromEverySendStatus = (
  operation: (
    tokens: Tokens["Service"],
    operationId: OperationId,
  ) => Effect.Effect<void, { readonly _tag: string }>,
) =>
  Effect.forEach(SEND_STATUSES, (from) =>
    Effect.gen(function* () {
      const secret = `sec-${from}`;
      const transfer = yield* seedTransfer(
        "send",
        from,
        mint,
        tokenOf(proof(2, secret)),
        2,
      );
      yield* seedProofs(
        mint,
        [proof(2, secret)],
        handedOutStateFor(from),
        transfer.id,
      );
      const result = yield* Effect.result(
        operation(yield* Tokens, transfer.id),
      );
      const { proofs, operations } = yield* inventory;
      return [
        from,
        Result.isSuccess(result)
          ? operationById(operations, transfer.id)?.status
          : result.failure._tag,
        stateOf(proofs, secret),
      ] as const;
    }),
  );

type Outcomes = Effect.Success<ReturnType<typeof outcomesFromEverySendStatus>>;

describe("Tokens send transitions", () => {
  it.each<
    [string, Parameters<typeof outcomesFromEverySendStatus>[0], Outcomes]
  >([
    [
      "reserves only issued sends for delivery",
      (tokens, id) => tokens.markPending(id),
      [
        ["issued", "pending", "handedOut"],
        ["pending", "InvalidTransferTransition", "handedOut"],
        ["externalized", "InvalidTransferTransition", "externalized"],
        ["done", "InvalidTransferTransition", "spent"],
        ["returned", "InvalidTransferTransition", "spent"],
      ],
    ],
    [
      "issues only pending sends",
      (tokens, id) => tokens.markIssued(id),
      [
        ["issued", "InvalidTransferTransition", "handedOut"],
        ["pending", "issued", "handedOut"],
        ["externalized", "InvalidTransferTransition", "externalized"],
        ["done", "InvalidTransferTransition", "spent"],
        ["returned", "InvalidTransferTransition", "spent"],
      ],
    ],
    [
      "externalizes issued and pending sends along with their proofs",
      (tokens, id) => tokens.markExternalized(id),
      [
        ["issued", "externalized", "externalized"],
        ["pending", "externalized", "externalized"],
        ["externalized", "InvalidTransferTransition", "externalized"],
        ["done", "InvalidTransferTransition", "spent"],
        ["returned", "InvalidTransferTransition", "spent"],
      ],
    ],
    [
      "forgets open sends without touching their handed-out proofs",
      (tokens, id) => tokens.forget(id),
      [
        ["issued", "done", "handedOut"],
        ["pending", "done", "handedOut"],
        ["externalized", "done", "externalized"],
        ["done", "InvalidTransferTransition", "spent"],
        ["returned", "InvalidTransferTransition", "spent"],
      ],
    ],
  ])("%s", async (_, transition, outcomes) => {
    const exit = await makeHarness().run(
      outcomesFromEverySendStatus(transition),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value).toEqual(outcomes);
  });
});

interface Seed {
  readonly kind: "send" | "receive";
  readonly status: OperationStatus;
  readonly error?: string;
}

/** Seeds one transfer over tokenA (its proofs out for a send) and returns it. */
const returnSeeded = (seed: Seed) =>
  Effect.gen(function* () {
    const transfer = yield* seedTransfer(
      seed.kind,
      seed.status,
      mint,
      tokenA,
      6,
      seed.error ?? null,
    );
    if (seed.kind === "send") {
      yield* seedProofs(
        mint,
        proofsA,
        seed.status === "externalized" ? "externalized" : "handedOut",
        transfer.id,
      );
    }
    const result = yield* Effect.result(
      (yield* Tokens).returnToWallet(transfer.id),
    );
    const { proofs, operations } = yield* inventory;
    return {
      transfer,
      result,
      proofs,
      stored: operationById(operations, transfer.id),
    };
  });

describe("Tokens.returnToWallet", () => {
  it("re-receives an issued send: fresh proofs in, handed-out proofs dead, send returned", async () => {
    const { run, events } = makeHarness({
      receive: () => Promise.resolve(swappedProofs),
    });

    const exit = await run(returnSeeded({ kind: "send", status: "issued" }));

    assert(Exit.isSuccess(exit));
    const { transfer, result, proofs, stored } = exit.value;
    assert(result._tag === "Success");
    expect(result.success).toMatchObject({
      operationId: transfer.id,
      mint,
      unit: "sat",
      amount: 5,
    });
    expect(result.success.tokenText).not.toBe(tokenA);

    expect(secretsOf(proofsIn(proofs, "available"))).toEqual([
      "fresh-1",
      "fresh-2",
    ]);
    expect(
      proofsIn(proofs, "available").every((p) => p.operationId === null),
    ).toBe(true);
    expect(secretsOf(proofsIn(proofs, "spent"))).toEqual(["sec-a1", "sec-a2"]);
    expect(stored).toMatchObject({ status: "returned", error: null });

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("cashu");
    expect(serialized).not.toContain("fresh-1");
  });

  it("retries a failed P2PK-locked receive only with its key", async () => {
    const ownerKey = P2pkUnlockingKey.make("0".repeat(63) + "1");
    const lockedToken = tokenOf({
      ...proof(6, ""),
      secret: createP2PKsecret(p2pkPubkeyOf(ownerKey)),
    });
    const { run } = makeHarness({
      receive: () => Promise.resolve(swappedProofs),
    });

    const exit = await run(
      Effect.gen(function* () {
        const tokens = yield* Tokens;
        const transfer = yield* seedTransfer(
          "receive",
          "failed",
          mint,
          lockedToken,
          6,
          rejected,
        );
        return {
          withoutKey: yield* Effect.result(tokens.returnToWallet(transfer.id)),
          withKey: yield* Effect.result(
            tokens.returnToWallet(transfer.id, { unlockingKey: ownerKey }),
          ),
        };
      }),
    );

    assert(Exit.isSuccess(exit));
    const { withoutKey, withKey } = exit.value;
    assert(withoutKey._tag === "Failure");
    expect(withoutKey.failure._tag).toBe("TokenLocked");
    expect(withKey._tag).toBe("Success");
  });

  it("closes an issued send as claimed when the mint says its proofs are gone", async () => {
    const { run } = makeHarness({
      receive: () =>
        Promise.reject(new MintOperationError(11001, "Token already spent.")),
    });

    const exit = await run(returnSeeded({ kind: "send", status: "issued" }));

    assert(Exit.isSuccess(exit));
    const { result, proofs, stored } = exit.value;
    assert(result._tag === "Failure");
    expect(result.failure).toMatchObject({ _tag: "TokenAlreadySpent", mint });
    expect(secretsOf(proofsIn(proofs, "spent"))).toEqual(["sec-a1", "sec-a2"]);
    expect(proofsIn(proofs, "available")).toEqual([]);
    expect(stored?.status).toBe("done");
    expect(JSON.parse(stored?.error ?? "")).toMatchObject({
      _tag: "TokenAlreadySpent",
    });
  });

  it.each([
    {
      name: "books what the mint signed",
      restore: () => Promise.resolve({ proofs: swappedProofs }),
      result: { _tag: "Success" },
      status: "returned",
      booked: ["fresh-1", "fresh-2"],
    },
    {
      name: "stays open while the mint refuses to restore",
      restore: () =>
        Promise.reject(new MintOperationError(20003, "restore disabled")),
      result: { _tag: "Failure", failure: { _tag: "MintRejected" } },
      status: "issued",
      booked: [],
    },
  ])(
    "never takes its own lost take-back for a claim: $name",
    async ({ restore, result, status, booked }) => {
      const { run, receiveCalls } = makeHarness({
        receive: () => Promise.reject(new Error("connection lost")),
        checkProofsStates: answerProofStates((secret) =>
          secret.startsWith("sec-") ? "SPENT" : "UNSPENT",
        ),
        restore,
      });

      const exit = await run(
        Effect.gen(function* () {
          const lost = yield* returnSeeded({ kind: "send", status: "issued" });
          const again = yield* Effect.result(
            (yield* Tokens).returnToWallet(lost.transfer.id),
          );
          const { proofs, operations } = yield* inventory;
          return {
            lost,
            again,
            proofs,
            stored: operationById(operations, lost.transfer.id),
          };
        }),
      );

      assert(Exit.isSuccess(exit));
      const { lost, again, proofs, stored } = exit.value;
      expect(again).toMatchObject(result);
      expect(stored).toMatchObject({ status, counter: lost.stored?.counter });
      expect(secretsOf(proofsIn(proofs, "available"))).toEqual(booked);
      expect(receiveCalls()).toBe(1);
    },
  );

  it.each([
    new MintOperationError(11001, "Token already spent."),
    new MintOperationError(11005, "outputs have already been signed before"),
  ])(
    "books a take-back whose first request ran only while it was being repeated: $code",
    async (answer) => {
      let swaps = 0;
      const { run, receiveCalls } = makeHarness({
        receive: () => {
          swaps += 1;
          return Promise.reject(
            swaps === 1 ? new Error("connection lost") : answer,
          );
        },
        checkProofsStates: answerProofStates((secret) =>
          secret.startsWith("sec-") ? "SPENT" : "UNSPENT",
        ),
        restore: () =>
          Promise.resolve({ proofs: swaps === 1 ? [] : swappedProofs }),
      });

      const exit = await run(
        Effect.gen(function* () {
          const lost = yield* returnSeeded({ kind: "send", status: "issued" });
          yield* (yield* Tokens).returnToWallet(lost.transfer.id);
          return { lost, ...(yield* inventory) };
        }),
      );

      assert(Exit.isSuccess(exit));
      const { lost, proofs, operations } = exit.value;
      expect(secretsOf(proofsIn(proofs, "available"))).toEqual([
        "fresh-1",
        "fresh-2",
      ]);
      // The repeat asked for the same outputs, so only one of them could run.
      expect(operationById(operations, lost.transfer.id)).toMatchObject({
        status: "returned",
        counter: lost.stored?.counter,
      });
      expect(receiveCalls()).toBe(2);
    },
  );

  it("keeps an externalized send in its status on a definitive rejection, recording it", async () => {
    const { run } = makeHarness({
      receive: () =>
        Promise.reject(new MintOperationError(20003, "keyset inactive")),
    });

    const exit = await run(
      returnSeeded({ kind: "send", status: "externalized" }),
    );

    assert(Exit.isSuccess(exit));
    const { result, proofs, stored } = exit.value;
    assert(result._tag === "Failure");
    expect(result.failure._tag).toBe("MintRejected");
    expect(secretsOf(proofsIn(proofs, "externalized"))).toEqual([
      "sec-a1",
      "sec-a2",
    ]);
    expect(stored?.status).toBe("externalized");
    expect(JSON.parse(stored?.error ?? "")).toMatchObject({
      _tag: "MintRejected",
      code: 20003,
    });
  });

  it("leaves a retried receive as it was when the mint reports its proofs spent", async () => {
    const { run, receiveCalls } = makeHarness({
      checkProofsStates: answerProofStates(() => "SPENT"),
    });

    const exit = await run(
      returnSeeded({ kind: "receive", status: "failed", error: rejected }),
    );

    assert(Exit.isSuccess(exit));
    const { result, proofs, stored } = exit.value;
    assert(result._tag === "Failure");
    expect(result.failure._tag).toBe("TokenAlreadySpent");
    expect(stored).toMatchObject({ status: "failed", error: rejected });
    expect(proofs).toEqual([]);
    expect(receiveCalls()).toBe(0);
  });
});

describe("Tokens.importProofs", () => {
  const draft = (cashuProof: CashuProof, state: ProofState = "available") =>
    new ImportProofDraft({
      mint,
      unit: sat,
      keysetId: KeysetId.make(cashuProof.id),
      amount: Amount.make(cashuProof.amount.toNumber()),
      secret: cashuProof.secret,
      C: cashuProof.C,
      dleq: null,
      state,
      operationId: null,
    });

  it("stores the proofs as the backup states them, skipping known secrets", async () => {
    const { run, events, receiveCalls } = makeHarness();

    const exit = await run(
      Effect.gen(function* () {
        const tokens = yield* Tokens;
        const first = yield* tokens.importProofs([
          draft(proof(4, "sec-a1")),
          draft(proof(8, "sec-b1"), "handedOut"),
        ]);
        const second = yield* tokens.importProofs([
          draft(proof(4, "sec-a1")),
          draft(proof(16, "sec-c1")),
        ]);
        return { first, second, ...(yield* inventory) };
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.first).toBe(2);
    expect(exit.value.second).toBe(1);
    expect(
      exit.value.proofs.map((p) => [p.secret, p.state, p.amount]).sort(),
    ).toEqual([
      ["sec-a1", "available", 4],
      ["sec-b1", "handedOut", 8],
      ["sec-c1", "available", 16],
    ]);
    expect(receiveCalls()).toBe(0);
    expect(JSON.stringify(events)).not.toContain("sec-a1");
  });
});

describe("Tokens.ingestLegacyRows", () => {
  const legacyRow = (
    id: string,
    tokenText: TokenText,
    state: LegacyTokenRow["state"],
    error: string | null = null,
  ): LegacyTokenRow =>
    new LegacyTokenRow({
      id,
      originalTokenText: tokenText,
      tokenText,
      state,
      error,
      createdAt: UnixSeconds.make(1_600_000_000),
    });

  const tokenC = tokenOf(proof(16, "sec-c1"));
  const tokenD = tokenOf(proof(32, "sec-d1"));
  const tokenE = tokenOf(proof(64, "sec-e1"));
  const tokenF = tokenOf(proof(128, "sec-f1"));
  const tokenG = tokenOf(proof(256, "sec-g1"));

  it("maps every legacy state onto proofs and operations", async () => {
    const { run, receiveCalls } = makeHarness();
    const rows = [
      legacyRow("pending", tokenA, "pending"),
      legacyRow("accepted", tokenB, "accepted"),
      legacyRow("issued", tokenC, "issued"),
      legacyRow("externalized", tokenD, "externalized"),
      legacyRow(
        "spent",
        tokenE,
        "error",
        encodeSpent(new TokenAlreadySpent({ mint })),
      ),
      legacyRow("rejected", tokenF, "error", rejected),
      legacyRow("broken", TokenText.make("cashuBnotatoken"), "accepted"),
    ];

    const exit = await run(
      Effect.gen(function* () {
        const report = yield* (yield* Tokens).ingestLegacyRows(rows);
        return { report, ...(yield* inventory) };
      }),
    );

    assert(Exit.isSuccess(exit));
    const { report, proofs, operations } = exit.value;
    expect(report).toMatchObject({ ingestedRows: 5, proofs: 5 });
    expect(receiveCalls()).toBe(0);

    expect(stateOf(proofs, "sec-a1")).toBeUndefined();
    expect(stateOf(proofs, "sec-b1")).toBe("available");
    expect(stateOf(proofs, "sec-e1")).toBe("spent");
    expect(stateOf(proofs, "sec-f1")).toBe("available");

    const issued = operations.find((op) => op.tokenText === tokenC);
    expect(issued).toMatchObject({
      kind: "send",
      status: "issued",
      mint,
      amount: 16,
      createdAt: 1_600_000_000,
    });
    expect(proofs.find((p) => p.secret === "sec-c1")).toMatchObject({
      state: "handedOut",
      operationId: issued?.id,
    });
    const externalized = operations.find((op) => op.tokenText === tokenD);
    expect(externalized).toMatchObject({
      kind: "send",
      status: "externalized",
    });
    expect(proofs.find((p) => p.secret === "sec-d1")).toMatchObject({
      state: "externalized",
      operationId: externalized?.id,
    });
    expect(operations).toHaveLength(2);
  });

  it("holds reserved rows under the pending melt whose inputs sum to them, the rest available", async () => {
    const { run } = makeHarness();

    const exit = await run(
      Effect.gen(function* () {
        const melt = yield* seedOperation(
          quoteOperation({ inputsTotal: Amount.make(6) }),
        );
        const report = yield* (yield* Tokens).ingestLegacyRows([
          legacyRow("linked", tokenA, "reserved"),
          legacyRow("orphan", tokenB, "reserved"),
        ]);
        return { melt, report, ...(yield* inventory) };
      }),
    );

    assert(Exit.isSuccess(exit));
    const { melt, report, proofs } = exit.value;
    expect(report).toMatchObject({ ingestedRows: 2, proofs: 3 });
    expect(proofs.find((p) => p.secret === "sec-a1")).toMatchObject({
      state: "held",
      operationId: melt.id,
    });
    expect(proofs.find((p) => p.secret === "sec-a2")).toMatchObject({
      state: "held",
      operationId: melt.id,
    });
    expect(proofs.find((p) => p.secret === "sec-b1")).toMatchObject({
      state: "available",
      operationId: null,
    });
  });

  it("sorts reserved rows an older release stored held by no operation, and nothing else", async () => {
    const { run } = makeHarness();

    const exit = await run(
      Effect.gen(function* () {
        const melt = yield* seedOperation(
          quoteOperation({ inputsTotal: Amount.make(6) }),
        );
        yield* seedProofs(
          mint,
          [...proofsA, proof(8, "sec-b1"), proof(16, "sec-c1")],
          "held",
        );
        const report = yield* (yield* Tokens).ingestLegacyRows([
          legacyRow("linked", tokenA, "reserved"),
          legacyRow("orphan", tokenB, "reserved"),
        ]);
        return { melt, report, ...(yield* inventory) };
      }),
    );

    assert(Exit.isSuccess(exit));
    const { melt, report, proofs } = exit.value;
    expect(report).toMatchObject({ ingestedRows: 0, proofs: 0 });
    expect(proofs.find((p) => p.secret === "sec-a1")).toMatchObject({
      state: "held",
      operationId: melt.id,
    });
    expect(proofs.find((p) => p.secret === "sec-b1")).toMatchObject({
      state: "available",
      operationId: null,
    });
    expect(proofs.find((p) => p.secret === "sec-c1")).toMatchObject({
      state: "held",
      operationId: null,
    });
  });

  it("skips proofs the inventory already holds and is idempotent", async () => {
    const { run, events } = makeHarness();

    const exit = await run(
      Effect.gen(function* () {
        yield* seedProofs(mint, [proof(8, "sec-b1")], "spent");
        const tokens = yield* Tokens;
        const rows = [
          legacyRow("known", tokenB, "accepted"),
          legacyRow("fresh", tokenG, "issued"),
        ];
        const first = yield* tokens.ingestLegacyRows(rows);
        const before = yield* inventory;
        const second = yield* tokens.ingestLegacyRows(rows);
        const after = yield* inventory;
        return { first, second, before, after };
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.first).toMatchObject({ ingestedRows: 1, proofs: 1 });
    expect(exit.value.second).toMatchObject({ ingestedRows: 0, proofs: 0 });
    expect(stateOf(exit.value.before.proofs, "sec-b1")).toBe("spent");
    expect(amountIn(exit.value.before.proofs, "handedOut")).toBe(256);
    expect(exit.value.after).toEqual(exit.value.before);
    expect(JSON.stringify(events)).not.toContain("cashu");
  });
});

describe("Tokens.reclaim", () => {
  it("reclaims closed sends, NFC and orphan proofs while preserving pending, unknown and held proofs", async () => {
    const { run, events, receiveCalls } = makeHarness({
      receive: async () => [
        proof(16, "reclaimed-fresh"),
        proof(4, "reclaimed-change"),
      ],
      checkProofsStates: async (proofs) =>
        (
          await answerProofStates((secret) =>
            secret === "claimed"
              ? "SPENT"
              : secret === "pending"
                ? "PENDING"
                : "UNSPENT",
          )(proofs)
        ).filter((state) => state.Y !== "unknown"),
    });
    const exit = await run(
      Effect.gen(function* () {
        const tokens = yield* Tokens;
        const closed = yield* seedTransfer("send", "done", mint, tokenA, 8);
        yield* seedProofs(mint, [proof(8, "closed")], "handedOut", closed.id);
        const nfc = yield* seedTransfer(
          "send",
          "externalized",
          mint,
          tokenB,
          10,
        );
        yield* seedProofs(
          mint,
          [proof(8, "nfc"), proof(2, "claimed")],
          "externalized",
          nfc.id,
        );
        yield* seedProofs(
          mint,
          [proof(8, "orphan"), proof(2, "pending"), proof(2, "unknown")],
          "handedOut",
        );
        yield* seedProofs(mint, [proof(8, "held")], "held");
        yield* seedProofs(mint, [proof(16, "keep")], "available");
        const ids = (yield* allProofs)
          .filter((p) => p.state !== "available")
          .map((p) => p.id);
        const report = yield* tokens.reclaim(ids);
        return { report, closed, nfc, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    const { report, proofs, operations, closed, nfc } = exit.value;
    expect(report.reclaimedAmount).toBe(20);
    expect(report.reclaimedProofs).toHaveLength(3);
    expect(report.spentProofs).toHaveLength(1);
    expect(report.unresolvedProofs).toHaveLength(3);
    expect(stateOf(proofs, "closed")).toBe("spent");
    expect(stateOf(proofs, "nfc")).toBe("spent");
    expect(stateOf(proofs, "claimed")).toBe("spent");
    expect(stateOf(proofs, "pending")).toBe("handedOut");
    expect(stateOf(proofs, "unknown")).toBe("handedOut");
    expect(stateOf(proofs, "held")).toBe("held");
    expect(stateOf(proofs, "keep")).toBe("available");
    expect(amountIn(proofs, "available")).toBe(36);
    expect(operationById(operations, closed.id)?.status).toBe("returned");
    expect(operationById(operations, nfc.id)?.status).toBe("returned");
    expect(receiveCalls()).toBe(1);
    expect(JSON.stringify(events)).not.toContain("reclaimed-fresh");
  });

  it("does not mark the whole batch spent when a recipient races the swap", async () => {
    const { run } = makeHarness({
      receive: () =>
        Promise.reject(new MintOperationError(11001, "Token already spent")),
    });
    const exit = await run(
      Effect.gen(function* () {
        const tokens = yield* Tokens;
        yield* seedProofs(mint, proofsA, "handedOut");
        const report = yield* tokens.reclaim(
          (yield* allProofs).map((p) => p.id),
        );
        return { report, ...(yield* inventory) };
      }),
    );
    assert(Exit.isSuccess(exit));
    expect(exit.value.report.unresolvedProofs).toHaveLength(2);
    expect(exit.value.report.reclaimedAmount).toBe(0);
    expect(exit.value.proofs.every((p) => p.state === "handedOut")).toBe(true);
  });
});

describe("Tokens.forget", () => {
  it("waits for a pass that is receiving the token, and leaves the receive booked", async () => {
    const loading = Effect.runSync(
      Deferred.make<LoadedWallet, MintUnreachable>(),
    );
    const stalls = { now: false };
    const unreachable = new MintUnreachable({ mint, detail: "fetch failed" });
    const layer = Layer.mergeAll(
      Tokens.layerWithoutDependencies,
      Receive.layerWithoutDependencies,
    ).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(
            WalletInstances,
            WalletInstances.of({
              loadFresh: () => Effect.die("not under test"),
              get: () =>
                stalls.now ? Deferred.await(loading) : Effect.fail(unreachable),
            }),
          ),
          inMemoryKeyValueStore,
          inMemoryProofStore,
          inMemoryOperationStore,
          recordingInspector().layer,
        ),
      ),
    );

    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        yield* TestClock.setTime(1_700_000_000_000);
        const receive = yield* Receive;
        const deferred = yield* Effect.flip(
          receive.receive(new ReceiveDraft({ text: tokenA })),
        );
        assert(deferred._tag === "ReceiveDeferred");
        stalls.now = true;
        const pass = yield* Effect.forkChild(receive.resumeDeferred());
        yield* settlePromises;
        const forget = yield* Effect.forkChild(
          Effect.flip((yield* Tokens).forget(deferred.operationId)),
        );
        yield* settlePromises;
        const waited = forget.pollUnsafe() === undefined;
        yield* Deferred.succeed(
          loading,
          fakeWallet({
            checkProofsStates: answerProofStates(),
            ...fakeReceiveSwap(() => Promise.resolve(swappedProofs)),
          }),
        );
        const results = yield* Fiber.join(pass);
        const refused = yield* runOnTestClock(Fiber.join(forget), "500 millis");
        return { waited, results, refused, ...(yield* inventory) };
      }).pipe(Effect.provide(layer), Effect.provide(TestClock.layer())),
    );

    assert(Exit.isSuccess(exit));
    const { waited, results, refused, operations } = exit.value;
    expect(waited).toBe(true);
    expect(results.map((result) => result.status)).toEqual(["received"]);
    expect(refused._tag).toBe("InvalidTransferTransition");
    expect(operations.map(({ kind, status }) => [kind, status])).toEqual([
      ["deferredReceive", "done"],
      ["receive", "done"],
    ]);
  });
});
