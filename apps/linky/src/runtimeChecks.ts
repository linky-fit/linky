import { bip39MnemonicToSeed } from "@linky-fit/identity";
import { recurringDueAt } from "@linky-fit/recurring-payment";
import { Effect } from "effect";

const utc = (month: number, day: number, hour: number, minute = 0) =>
  Date.UTC(2026, month - 1, day, hour, minute) / 1000;

// The DST cases of packages/recurring-payment/src/schedule.test.ts, run on this runtime's Intl.
const dstCases = [
  {
    name: "daily across DST start",
    anchor: utc(3, 28, 8),
    unit: "day",
    expected: utc(3, 29, 7),
  },
  {
    name: "weekly across DST end",
    anchor: utc(10, 20, 16, 30),
    unit: "week",
    expected: utc(10, 27, 17, 30),
  },
  {
    name: "wall clock in DST gap",
    anchor: utc(3, 28, 1, 30),
    unit: "day",
    expected: utc(3, 29, 1, 30),
  },
  {
    name: "ambiguous wall clock",
    anchor: utc(10, 24, 0, 30),
    unit: "day",
    expected: utc(10, 25, 1, 30),
  },
] as const;

/** Exercises what the packages need from the JS runtime and reports one line per check. */
export const runRuntimeChecks = async (
  mnemonic: string,
): Promise<ReadonlyArray<string>> => {
  const lines = dstCases.map(({ name, anchor, unit, expected }) => {
    const actual = recurringDueAt(
      anchor,
      { unit, count: 1 },
      1,
      "Europe/Prague",
    );
    return `${actual === expected ? "PASS" : "FAIL"} ${name} (${actual})`;
  });
  const started = performance.now();
  const seed = await Effect.runPromise(bip39MnemonicToSeed(mnemonic));
  lines.push(
    `PASS bip39 seed ${seed.length} bytes in ${Math.round(performance.now() - started)} ms`,
    `${typeof crypto.randomUUID() === "string" ? "PASS" : "FAIL"} crypto.randomUUID`,
  );
  return lines;
};
