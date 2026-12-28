import { Effect, Exit } from "effect";
import { MintUnreachable } from "../../domain/errors";
import { Amount, KeysetId, MintUrl } from "../../domain/primitives";
import type { ProofStateEntry } from "../../internal/proofStates";
import { Proof } from "../../token/domain";
import { scanKeyset } from "./scan";
import type { KeysetScanInput, RestoreBatch } from "./scan";

/**
 * Behavior pinned from the web app's
 * `hooks/cashu/cashuRestoreScanner.test.ts`: where the window starts, how the
 * cursor is derived, when the deep pass runs, and that a failed request
 * leaves the keyset untouched.
 */

const mint = MintUrl.make("https://mint.example");

const proof = (secret: string): Proof =>
  new Proof({
    id: KeysetId.make("009a1f293253e41e"),
    amount: Amount.make(1),
    secret,
    C: "02" + "ab".repeat(32),
  });

const batch = (
  proofs: ReadonlyArray<Proof>,
  lastCounterWithSignature: number | null,
): RestoreBatch => ({ proofs, lastCounterWithSignature });

interface Harness {
  readonly input: KeysetScanInput;
  readonly restoreStarts: Array<number>;
  readonly checked: Array<ReadonlyArray<string>>;
}

const harness = (args: {
  restore: (start: number) => Effect.Effect<RestoreBatch, MintUnreachable>;
  proofStates?: (
    proofs: ReadonlyArray<Proof>,
  ) => Effect.Effect<ReadonlyArray<ProofStateEntry>, MintUnreachable>;
  knownSecrets?: ReadonlyArray<string>;
  cursor: number;
  counter: number;
}): Harness => {
  const restoreStarts: Array<number> = [];
  const checked: Array<ReadonlyArray<string>> = [];
  return {
    restoreStarts,
    checked,
    input: {
      restoreFrom: (start) => {
        restoreStarts.push(start);
        return args.restore(start);
      },
      proofStates: (proofs) => {
        checked.push(proofs.map((entry) => entry.secret));
        return (
          args.proofStates ??
          ((candidates: ReadonlyArray<Proof>) =>
            Effect.succeed(candidates.map(() => ({ state: "UNSPENT" }))))
        )(proofs);
      },
      knownSecrets: () => Effect.succeed(new Set(args.knownSecrets ?? [])),
      cursor: args.cursor,
      counter: args.counter,
    },
  };
};

describe("scanKeyset", () => {
  it("scans behind the high-water mark and returns fresh unspent proofs", async () => {
    const { input, restoreStarts, checked } = harness({
      cursor: 5000,
      counter: 4500,
      knownSecrets: ["known"],
      restore: (start) =>
        Effect.succeed(
          start === 1000
            ? batch([proof("known"), proof("fresh"), proof("spent")], 4500)
            : batch([], null),
        ),
      proofStates: (proofs) =>
        Effect.succeed(
          proofs.map((entry) => ({
            state: entry.secret === "spent" ? "SPENT" : "UNSPENT",
          })),
        ),
    });

    const scan = await Effect.runPromise(scanKeyset(input));

    // Window start = max(cursor, counter) - 4000; 4801 is past the gap limit.
    expect(restoreStarts).toEqual([1000, 4801]);
    // The already-stored proof is dropped before the states are requested, so
    // the answer stays aligned to what was asked.
    expect(checked).toEqual([["fresh", "spent"]]);
    expect(scan).toMatchObject({ nextCursor: 4501 });
    expect(scan.proofs.map((p) => p.secret)).toEqual(["fresh"]);
  });

  it("deep scans from zero when the recent window has no spendable proofs", async () => {
    const { input, restoreStarts } = harness({
      cursor: 4200,
      counter: 4200,
      restore: (start) =>
        start === 0
          ? Effect.succeed(batch([proof("deep")], 100))
          : Effect.succeed(batch([], null)),
    });

    const scan = await Effect.runPromise(scanKeyset(input));

    expect(restoreStarts).toEqual([
      ...Array.from({ length: 14 }, (_, i) => 200 + 300 * i),
      0,
    ]);
    expect(scan).toMatchObject({ nextCursor: 101 });
    expect(scan.proofs.map((p) => p.secret)).toEqual(["deep"]);
  });

  it("crosses a gap longer than the limit below the known counter", async () => {
    const { input, restoreStarts } = harness({
      cursor: 0,
      counter: 700,
      restore: (start) =>
        Effect.succeed(
          start === 600 ? batch([proof("orphan")], 650) : batch([], null),
        ),
    });

    const scan = await Effect.runPromise(scanKeyset(input));

    expect(restoreStarts).toEqual([0, 300, 600]);
    expect(scan).toMatchObject({ nextCursor: 651 });
    expect(scan.proofs.map((p) => p.secret)).toEqual(["orphan"]);
  });

  it("fails when the deep pass fails, so an unfinished scan never reads as complete", async () => {
    const { input, restoreStarts } = harness({
      cursor: 9000,
      counter: 0,
      restore: (start) =>
        start === 0
          ? new MintUnreachable({ mint, detail: null })
          : Effect.succeed(batch([], 8900)),
    });

    const exit = await Effect.runPromiseExit(scanKeyset(input));

    expect(restoreStarts).toEqual([5000, 0]);
    expect(exit).toEqual(
      Exit.fail(new MintUnreachable({ mint, detail: null })),
    );
  });

  it("fails when the found proofs' states cannot be checked", async () => {
    const { input } = harness({
      cursor: 0,
      counter: 0,
      restore: () => Effect.succeed(batch([proof("fresh")], 10)),
      proofStates: () => new MintUnreachable({ mint, detail: null }),
    });

    const exit = await Effect.runPromiseExit(scanKeyset(input));

    expect(exit).toEqual(
      Exit.fail(new MintUnreachable({ mint, detail: null })),
    );
  });
});
