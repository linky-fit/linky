import { Effect } from "effect";
import { Amount, KeysetId, MintUrl } from "../domain/primitives";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { fakeWallet } from "../testing/fakeWallet";
import { Proof } from "../token/domain";
import {
  answerAt,
  checkProofStates,
  spentSecrets,
  unspentProofs,
} from "./proofStates";
import type { ProofStateEntry } from "./proofStates";

/**
 * Behavior pinned from the web app's `utils/cashuProofs.test.ts` and
 * `hooks/cashu/cashuProofState.test.ts`, adapted to the package's proofs and
 * effects. The rules are the same: one call for every group, offsets slice
 * the answer, PENDING is not spent, and a truncated answer never convicts a
 * row.
 */

const keysetHex = KeysetId.make("009a1f293253e41e");
const mint = MintUrl.make("https://mint.example");

const proof = (secret: string): Proof =>
  new Proof({
    id: keysetHex,
    amount: Amount.make(1),
    secret,
    C: "02" + "ab".repeat(32),
  });

const states = (...names: ReadonlyArray<string>): Array<ProofStateEntry> =>
  names.map((state) => ({ state }));

describe("unspentProofs / spentSecrets", () => {
  it("keeps alignment with the input order", () => {
    const proofs = ["p1", "p2", "p3"].map(proof);

    expect(
      unspentProofs(proofs, states("UNSPENT", "SPENT", "UNSPENT")).map(
        (entry) => entry.secret,
      ),
    ).toEqual(["p1", "p3"]);
  });
});

type StateName = "UNSPENT" | "PENDING" | "SPENT";

const walletAnswering = (
  answer: (secrets: ReadonlyArray<string>) => Promise<Array<StateName>>,
): LoadedWallet =>
  fakeWallet({
    keysetId: keysetHex,
    checkProofsStates: (proofs) => {
      const secrets = proofs.map((entry) => entry.secret ?? "");
      return answer(secrets).then((names) =>
        names.map((state, index) => ({
          Y: secrets[index] ?? "",
          state,
          witness: null,
        })),
      );
    },
  });

describe("checkProofStates", () => {
  it("preserves index alignment when a chunk returns fewer or more states than asked", async () => {
    const inputs = Array.from({ length: 220 }, (_, index) =>
      proof(`p-${index}`),
    );
    const wallet = walletAnswering((secrets) => {
      const first = secrets[0];
      if (first === "p-0") {
        // Short chunk: only 2 answers for 100 proofs.
        return Promise.resolve(["UNSPENT", "SPENT"]);
      }
      if (first === "p-100") {
        // Overlong chunk: 103 answers for 100 proofs.
        return Promise.resolve([
          ...Array.from({ length: 100 }, () => "UNSPENT" as const),
          "SPENT",
          "SPENT",
          "SPENT",
        ]);
      }
      return Promise.resolve(secrets.map(() => "SPENT" as const));
    });

    const result = await Effect.runPromise(
      checkProofStates(wallet, mint, inputs),
    );

    expect(result).toHaveLength(220);
    expect(answerAt(result, 0)).toBe("unspent");
    expect(answerAt(result, 1)).toBe("spent");
    // Unanswered tail of chunk 1 must stay unknown — never shifted to chunk 2/3.
    expect(answerAt(result, 2)).toBe("unknown");
    expect(answerAt(result, 99)).toBe("unknown");
    // Chunk 2 and chunk 3 stay at their exact input offsets.
    expect(answerAt(result, 100)).toBe("unspent");
    expect(answerAt(result, 199)).toBe("unspent");
    expect(answerAt(result, 200)).toBe("spent");
    expect(answerAt(result, 219)).toBe("spent");
    const spent = spentSecrets(inputs, result);
    expect(spent.has("p-1")).toBe(true);
    expect(spent.has("p-2")).toBe(false);
    expect(spent.has("p-99")).toBe(false);
    expect(spent.has("p-100")).toBe(false);
    expect(spent.has("p-200")).toBe(true);
  });

  it("fails the whole check when any chunk fails", async () => {
    const inputs = Array.from({ length: 250 }, (_, index) =>
      proof(`p-${index}`),
    );
    const wallet = walletAnswering((secrets) =>
      secrets[0] === "p-100"
        ? Promise.reject(new TypeError("chunk 2 failed"))
        : Promise.resolve(secrets.map(() => "SPENT" as const)),
    );

    const failure = await Effect.runPromise(
      Effect.flip(checkProofStates(wallet, mint, inputs)),
    );

    expect(failure).toMatchObject({ _tag: "MintUnreachable", mint });
  });
});
