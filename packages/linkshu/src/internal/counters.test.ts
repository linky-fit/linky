import { Effect, Exit } from "effect";
import {
  Amount,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  TokenText,
} from "../domain/primitives";
import { NewOperation, OperationStore } from "../ports/OperationStore";
import { makeInMemoryOperationStore } from "../ports/inMemoryOperationStore";
import { makeInMemoryProofStore } from "../ports/inMemoryProofStore";
import { ProofStore } from "../ports/ProofStore";
import { fakeWallet, proof } from "../testing/fakeWallet";
import { seedProofs, seedTransfer } from "../testing/inventory";
import {
  inMemoryKeyValueStore,
  makeInMemoryKeyValueStore,
} from "../ports/inMemoryKeyValueStore";
import { KeyValueStore } from "../ports/KeyValueStore";
import { recordingInspector } from "../testing/inspector";
import {
  advanceCounterTo,
  deterministicCounterKey,
  nextCounter,
  readCounter,
} from "./counters";
import type { CounterScope } from "./counters";

const scope: CounterScope = {
  mint: MintUrl.make("https://mint.example"),
  unit: CurrencyUnit.make("sat"),
  keysetId: KeysetId.make("009a1f293253e41e"),
};

describe("deterministicCounterKey", () => {
  it("is a stable linkshu-prefixed key per mint/unit/keyset", () => {
    expect(deterministicCounterKey(scope)).toBe(
      "linkshu.detCounter.https%3A%2F%2Fmint.example.sat.009a1f293253e41e",
    );
  });
});

describe("advanceCounterTo", () => {
  it("advances monotonically and never moves backwards", async () => {
    const { service: inspector } = recordingInspector();
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore;
        // Fresh scope reads as 1: slot 0 is cashu-ts's auto-assign sentinel.
        expect(yield* readCounter(kv, scope)).toBe(1);
        expect(yield* advanceCounterTo(kv, inspector, scope, 5, "used")).toBe(
          5,
        );
        // Backwards target is ignored; the stored value wins.
        expect(
          yield* advanceCounterTo(
            kv,
            inspector,
            scope,
            3,
            "collision-recovery",
          ),
        ).toBe(5);
        return yield* readCounter(kv, scope);
      }).pipe(Effect.provide(inMemoryKeyValueStore)),
    );
    expect(exit).toEqual(Exit.succeed(5));
  });
});

describe("nextCounter", () => {
  it("only follows a higher position backed by this seed, mint, unit and keyset", async () => {
    const kv = makeInMemoryKeyValueStore();
    const operationStore = makeInMemoryOperationStore();
    const proofStore = makeInMemoryProofStore();
    const wallet = fakeWallet({ secretAt: (_, slot) => String(slot) });
    const next = nextCounter({ kv, operationStore, proofStore }, wallet, scope);
    await Effect.runPromise(
      Effect.gen(function* () {
        const row = yield* seedTransfer(
          "send",
          "issued",
          scope.mint,
          TokenText.make("cashuBsend"),
          8,
        );
        const add = (fields: Partial<NewOperation>) =>
          operationStore.insert(
            new NewOperation({
              ...row,
              ...scope,
              tokenText: TokenText.make(
                "cashuB" + (fields.counterAfterSwap ?? fields.counter),
              ),
              ...fields,
            }),
          );
        yield* seedProofs(
          scope.mint,
          [9, 19, 29, 39, 49].map((n) => proof(1, String(n))),
        );
        yield* add({
          counterAfterSwap: 20,
          mint: MintUrl.make("https://other.example"),
        });
        yield* add({ counterAfterSwap: 30, unit: CurrencyUnit.make("usd") });
        yield* add({ counterAfterSwap: 40, keysetId: KeysetId.make("00aa") });
        yield* add({ counterAfterSwap: 50, keysetId: null });
        yield* add({ counterAfterSwap: 60 });
        yield* seedProofs(scope.mint, [proof(1, "other-seed-59")]);
        expect(yield* next).toBe(1);
        yield* add({ counterAfterSwap: 10 });
        expect(yield* next).toBe(10);
        const exact = yield* add({ counterAfterSwap: 73 });
        expect(yield* next).toBe(10);
        yield* seedProofs(scope.mint, [proof(1, "9")], "handedOut", exact.id);
        expect(yield* next).toBe(73);
        yield* kv.set(deterministicCounterKey(scope), "100");
        expect(yield* next).toBe(100);
        yield* add({
          kind: "melt",
          amount: Amount.make(8),
          inputsTotal: Amount.make(11),
          counter: 101,
        });
        yield* seedProofs(scope.mint, [proof(1, "100")]);
        expect(yield* next).toBe(103);
        // A receive records only its first slot; collision recovery finds the rest.
        yield* add({ kind: "receive", counter: 150 });
        yield* seedProofs(scope.mint, [proof(1, "150")], "spent");
        expect(yield* next).toBe(151);
      }).pipe(
        Effect.provideService(OperationStore, operationStore),
        Effect.provideService(ProofStore, proofStore),
      ),
    );
  });
});
