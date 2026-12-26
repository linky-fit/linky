import type { Proof as CashuProof } from "@cashu/cashu-ts";
import { getEncodedToken, MintInfo } from "@cashu/cashu-ts";
import { Effect, Exit, Layer, Option } from "effect";
import { MintUnreachable } from "../domain/errors";
import {
  KeysetId,
  MintUrl,
  OperationId,
  TokenText,
} from "../domain/primitives";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { inMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import { inMemoryOperationStore } from "../ports/inMemoryOperationStore";
import { inMemoryProofStore } from "../ports/inMemoryProofStore";
import { OperationStore } from "../ports/OperationStore";
import type { OperationStatus } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import type { ProofState, StoredProof } from "../ports/ProofStore";
import {
  answerProofStates,
  fakeMintInfo,
  fakeReceiveSwap,
  fakeWallet,
  KEYSET_HEX,
  proof,
} from "../testing/fakeWallet";
import type { ProofStateName } from "../testing/fakeWallet";
import { recordingInspector } from "../testing/inspector";
import {
  allProofs,
  proofsIn,
  seedProofs,
  seedTransfer,
} from "../testing/inventory";
import { Validation } from "./Validation";

const mint = MintUrl.make("https://mint.example");
const otherMint = MintUrl.make("https://other.example");

const tokenOf = (...proofs: ReadonlyArray<CashuProof>): TokenText =>
  TokenText.make(getEncodedToken({ mint, unit: "sat", proofs: [...proofs] }));

const a1 = proof(4, "sec-a1");
const a2 = proof(2, "sec-a2");
const b1 = proof(8, "sec-b1");
const b4 = proof(4, "sec-b4");
const b5 = proof(1, "sec-b5");
const z1 = proof(3, "sec-z1");
const o1 = proof(16, "sec-o1");
const tokenA = tokenOf(a1, a2);
const tokenB = tokenOf(b1);

const pushingMintInfo = new MintInfo({
  ...fakeMintInfo().cache,
  nuts: {
    ...fakeMintInfo().cache.nuts,
    "17": {
      supported: [{ method: "bolt11", unit: "sat", commands: ["proof_state"] }],
    },
  },
});

interface HarnessArgs {
  stateOf?: (secret: string) => ProofStateName;
  restore?: LoadedWallet["restore"];
  on?: LoadedWallet["on"];
}

const makeWallet = (args: HarnessArgs): LoadedWallet =>
  fakeWallet({
    checkProofsStates: answerProofStates(args.stateOf),
    ...fakeReceiveSwap(() => Promise.reject(new Error("not under test"))),
    ...(args.restore ? { restore: args.restore } : {}),
    ...(args.on ? { on: args.on, getMintInfo: () => pushingMintInfo } : {}),
  });

const makeHarness = (args: HarnessArgs = {}) => {
  const inspector = recordingInspector();
  const wallet = makeWallet(args);
  const layer = Validation.layerWithoutDependencies.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            // Only the mint under test loads; anything else is a second mint
            // this wallet cannot reach right now.
            get: (requested) =>
              requested === mint
                ? Effect.succeed(wallet)
                : Effect.fail(
                    new MintUnreachable({ mint: requested, detail: null }),
                  ),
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
    program: Effect.Effect<A, E, Validation | ProofStore | OperationStore>,
  ) => Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
  return { run, events: inspector.events };
};

interface ProofSeed {
  readonly proofs: ReadonlyArray<CashuProof>;
  readonly state?: ProofState;
  readonly operationId?: OperationId | null;
  readonly mint?: MintUrl;
}

/** Seeds proofs, runs one validation call, and reports the resulting inventory. */
const withProofs = <A, E>(
  seeds: ReadonlyArray<ProofSeed>,
  operation: (validation: Validation["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    yield* Effect.forEach(seeds, (seed) =>
      seedProofs(
        seed.mint ?? mint,
        seed.proofs,
        seed.state ?? "available",
        seed.operationId ?? null,
      ),
    );
    const result = yield* operation(yield* Validation);
    return { result, proofs: yield* allProofs };
  });

const stateOfSecret = (
  proofs: ReadonlyArray<StoredProof>,
  secret: string,
): ProofState | undefined =>
  proofs.find((proof) => proof.secret === secret)?.state;

const statesOf = (proofs: ReadonlyArray<StoredProof>): ReadonlyArray<string> =>
  proofs.map((proof) => proof.state);

/** A `send` transfer carrying `tokenText`, with its proofs handed out under it. */
const seedSend = (
  status: OperationStatus,
  tokenText: TokenText,
  proofs: ReadonlyArray<CashuProof>,
  proofState: ProofState = "handedOut",
) =>
  Effect.gen(function* () {
    const operation = yield* seedTransfer(
      "send",
      status,
      mint,
      tokenText,
      proofs.reduce((sum, entry) => sum + entry.amount.toNumber(), 0),
    );
    yield* seedProofs(mint, proofs, proofState, operation.id);
    return operation;
  });

const operationStatus = (id: OperationId) =>
  Effect.map(
    Effect.flatMap(OperationStore, (store) => store.loadAll),
    (operations) => operations.find((operation) => operation.id === id)?.status,
  );

describe("Validation.checkAll", () => {
  it("marks spent proofs spent, leaves the rest, and reports the unreachable mint", async () => {
    const { run, events } = makeHarness({
      stateOf: (secret) => (secret === "sec-z1" ? "SPENT" : "UNSPENT"),
    });

    const exit = await run(
      withProofs(
        [
          { proofs: [a1, a2] },
          { proofs: [b1] },
          { proofs: [z1] },
          { proofs: [o1], mint: otherMint },
        ],
        (validation) => validation.checkAll,
      ),
    );

    assert(Exit.isSuccess(exit));
    const { result, proofs } = exit.value;

    expect(result.checkedProofs).toBe(4);
    expect(result.markedSpent).toHaveLength(1);
    expect(result.markedSpent[0]?.amount).toBe(3);
    // The other mint is its own group, and it is not reachable here.
    expect(result.unavailableMints).toEqual([otherMint]);

    expect(stateOfSecret(proofs, "sec-z1")).toBe("spent");
    expect(stateOfSecret(proofs, "sec-o1")).toBe("available");
    expect(proofsIn(proofs, "available")).toHaveLength(4);
    // Nothing is deleted: the spent proof stays for dedup.
    expect(proofs).toHaveLength(5);

    // No key material: neither token text nor proof secrets in any event.
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("cashu");
    expect(serialized).not.toContain("sec-a1");
  });

  it("leaves a held proof alone while its holder has not synced", async () => {
    // A held envelope or melt proof whose operationId column arrives after
    // its state column must never become spendable balance.
    const { run } = makeHarness();
    const knownMelt = OperationId.make("melt-1");

    const exit = await run(
      withProofs(
        [
          { proofs: [b1], state: "held", operationId: null },
          { proofs: [a1], state: "held", operationId: knownMelt },
        ],
        (validation) => validation.checkAll,
      ),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.result.checkedProofs).toBe(0);
    expect(stateOfSecret(exit.value.proofs, "sec-b1")).toBe("held");
    expect(stateOfSecret(exit.value.proofs, "sec-a1")).toBe("held");
  });
});

describe("Validation.checkTransfer", () => {
  const checkSend = (status: OperationStatus = "issued") =>
    Effect.gen(function* () {
      const operation = yield* seedSend(status, tokenA, [a1, a2]);
      const result = yield* (yield* Validation).checkTransfer(operation.id);
      return {
        result,
        proofs: yield* allProofs,
        status: yield* operationStatus(operation.id),
      };
    });

  it("closes a handed-out send as claimed once every proof is spent", async () => {
    const { run } = makeHarness({ stateOf: () => "SPENT" });

    const exit = await run(checkSend());

    assert(Exit.isSuccess(exit));
    expect(exit.value.result.status).toBe("spent");
    expect(statesOf(exit.value.proofs)).toEqual(["spent", "spent"]);
    // Spent proofs still name the send that handed them out.
    expect(exit.value.proofs.every((proof) => proof.operationId !== null)).toBe(
      true,
    );
    expect(exit.value.status).toBe("done");
  });
});

describe("Validation.checkIssued", () => {
  it("closes the send whose recipient claimed it and leaves the other alone", async () => {
    const { run } = makeHarness({
      stateOf: (secret) => (secret === "sec-b1" ? "SPENT" : "UNSPENT"),
    });

    const exit = await run(
      Effect.gen(function* () {
        const sendA = yield* seedSend("issued", tokenA, [a1, a2]);
        const sendB = yield* seedSend("issued", tokenB, [b1]);
        const result = yield* (yield* Validation).checkIssued;
        return {
          result,
          sendB,
          proofs: yield* allProofs,
          statusA: yield* operationStatus(sendA.id),
          statusB: yield* operationStatus(sendB.id),
        };
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.result.claimed).toEqual([
      expect.objectContaining({ operationId: exit.value.sendB.id, amount: 8 }),
    ]);
    expect(exit.value.statusB).toBe("done");
    expect(exit.value.statusA).toBe("issued");
    expect(
      exit.value.proofs.find((proof) => proof.secret === "sec-b1"),
    ).toMatchObject({ state: "spent", operationId: exit.value.sendB.id });
    expect(stateOfSecret(exit.value.proofs, "sec-a1")).toBe("handedOut");
  });

  it.each([
    {
      name: "signed",
      signed: [proof(4, "fresh-1"), proof(1, "fresh-2")],
      status: "issued",
    },
    {
      name: "slot used by another device",
      signed: [proof(1, "other")],
      status: "done",
    },
    { name: "never signed", signed: [], status: "done" },
    {
      name: "slot another device's take-back used",
      signed: [proof(4, "other-1"), proof(1, "other-2")],
      sameSlot: "returned" as const,
      status: "done",
    },
    {
      name: "signed, slot named by a send that was claimed",
      signed: [proof(4, "fresh-1"), proof(1, "fresh-2")],
      sameSlot: "done" as const,
      status: "issued",
    },
    {
      name: "slot another device's send used",
      signed: [b4, b5],
      otherSend: [b4, b5],
      status: "done",
    },
  ])(
    "leaves a send open only when its own take-back spent it: attempt $name",
    async ({ signed, sameSlot, otherSend, status }) => {
      const { run } = makeHarness({
        stateOf: () => "SPENT",
        restore: () => Promise.resolve({ proofs: signed }),
      });

      const exit = await run(
        Effect.gen(function* () {
          const send = yield* seedSend("issued", tokenA, [a1, a2]);
          const slot = { keysetId: KeysetId.make(KEYSET_HEX), counter: 7 };
          const operations = yield* OperationStore;
          yield* operations.update(send.id, slot);
          if (sameSlot !== undefined) {
            const other = yield* seedSend(sameSlot, tokenB, [b1]);
            yield* operations.update(other.id, slot);
          }
          if (otherSend !== undefined) {
            yield* seedSend("issued", tokenOf(...otherSend), otherSend);
          }
          const { takenBack } = yield* (yield* Validation).checkIssued;
          return {
            send,
            takenBack,
            proofs: yield* allProofs,
            status: yield* operationStatus(send.id),
          };
        }),
      );

      assert(Exit.isSuccess(exit));
      const { send, takenBack, proofs } = exit.value;
      const ours = status === "issued";
      expect(exit.value.status).toBe(status);
      expect(takenBack).toEqual(ours ? [send.id] : []);
      expect(stateOfSecret(proofs, "sec-a1")).toBe(
        ours ? "handedOut" : "spent",
      );
    },
  );

  it("does not close a send whose proofs are only partly spent", async () => {
    const { run } = makeHarness({
      stateOf: (secret) => (secret === "sec-a1" ? "SPENT" : "UNSPENT"),
    });

    const exit = await run(
      Effect.gen(function* () {
        const send = yield* seedSend("issued", tokenA, [a1, a2]);
        const result = yield* (yield* Validation).checkIssued;
        return {
          result,
          proofs: yield* allProofs,
          status: yield* operationStatus(send.id),
        };
      }),
    );

    assert(Exit.isSuccess(exit));
    expect(exit.value.result.claimed).toEqual([]);
    expect(exit.value.status).toBe("issued");
    expect(stateOfSecret(exit.value.proofs, "sec-a1")).toBe("spent");
    expect(stateOfSecret(exit.value.proofs, "sec-a2")).toBe("handedOut");
  });
});

describe("Validation.inspectProofStates", () => {
  it("snapshots every unspent proof without changing it or exposing secrets", async () => {
    const { run, events } = makeHarness({
      stateOf: (secret) =>
        secret === "sec-a2"
          ? "PENDING"
          : secret === "sec-b1"
            ? "SPENT"
            : "UNSPENT",
    });

    const exit = await run(
      withProofs(
        [
          { proofs: [a1, a2] },
          { proofs: [b1], state: "held", operationId: null },
          { proofs: [z1], state: "spent" },
          { proofs: [o1], mint: otherMint },
        ],
        (validation) => validation.inspectProofStates,
      ),
    );

    assert(Exit.isSuccess(exit));
    const { result, proofs } = exit.value;
    const idOf = (secret: string) =>
      proofs.find((proof) => proof.secret === secret)?.id;
    expect(result).toEqual([
      { proofId: idOf("sec-a1"), state: "unspent" },
      { proofId: idOf("sec-a2"), state: "pending" },
      { proofId: idOf("sec-b1"), state: "spent" },
      // The other mint cannot be reached: unknown, not spent.
      { proofId: idOf("sec-o1"), state: "unknown" },
    ]);
    // Read-only: the mint's answers change nothing in the store.
    expect(statesOf(proofs)).toEqual([
      "available",
      "available",
      "held",
      "spent",
      "available",
    ]);
    expect(JSON.stringify(events)).not.toContain("sec-a1");
    expect(JSON.stringify(events)).not.toContain("cashu");
  });
});

describe("Validation.awaitSpent", () => {
  it.each([
    { name: "the recipient spent every proof", completes: true },
    { name: "one proof is unspent", unspent: "sec-a2", completes: false },
    { name: "a take-back may have spent it", slot: 7, completes: false },
  ])(
    "completes $completes when $name",
    async ({ unspent, slot, completes }) => {
      const { run } = makeHarness({
        on: {
          mintQuoteUpdates: () => Promise.reject(new Error("not under test")),
          proofStateUpdates: async (proofs, onUpdate) => {
            for (const { secret } of proofs)
              onUpdate({
                Y: secret,
                state: secret === unspent ? "UNSPENT" : "SPENT",
                witness: null,
              });
            return () => {};
          },
        },
      });

      const exit = await run(
        Effect.gen(function* () {
          const send = yield* seedSend("issued", tokenA, [a1, a2]);
          if (slot !== undefined)
            yield* (yield* OperationStore).update(send.id, { counter: slot });
          return yield* (yield* Validation)
            .awaitSpent(send.id)
            .pipe(Effect.timeoutOption("50 millis"));
        }),
      );

      assert(Exit.isSuccess(exit));
      expect(Option.isSome(exit.value)).toBe(completes);
    },
  );
});
