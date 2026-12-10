import { describe, expect, it } from "vitest";
import type { FiatRatesPerBtc } from "./amount";
import { recurringEnvelopeKey, type RecurringPaymentOrder } from "./order";
import { DUE, HOUR, MINT, recurringOrderFixture } from "./testing/orders";
import { planRecurringPaymentTick } from "./tick";

const order = recurringOrderFixture;

const plan = (
  orders: RecurringPaymentOrder[],
  nowSec: number,
  extra: {
    balanceSat?: number;
    balanceMint?: string;
    fiatRates?: FiatRatesPerBtc | null;
    funded?: [string, number][];
  } = {},
) =>
  planRecurringPaymentTick({
    orders,
    nowSec,
    balanceSatByMint: new Map([
      [extra.balanceMint ?? MINT, extra.balanceSat ?? 1_000],
    ]),
    fiatRates: extra.fiatRates ?? null,
    fundedEnvelopeSat: new Map(extra.funded ?? []),
    retryNotBeforeSec: new Map(),
  });

describe("planRecurringPaymentTick", () => {
  describe("sending", () => {
    it("does nothing before the due time", () => {
      expect(plan([order()], DUE - 1)).toEqual([]);
    });

    it("pays at the due time", () => {
      expect(plan([order()], DUE)).toMatchObject([
        {
          kind: "run",
          runIndex: 0,
          amountSat: 100,
          dueAtSec: DUE,
          missedCount: 0,
        },
      ]);
    });
  });

  describe("funds and failures", () => {
    it("waits for funds for the whole period, then folds into the next one", () => {
      const poor = { balanceSat: 50 };
      expect(plan([order()], DUE + HOUR, poor)).toMatchObject([
        { kind: "waitFunds", dueAtSec: DUE },
      ]);
      expect(plan([order()], DUE + 6 * HOUR - 1, poor)).toMatchObject([
        { kind: "waitFunds", dueAtSec: DUE },
      ]);
      // The next occurrence (6 h) is due: this one is skipped, not paid twice.
      expect(plan([order()], DUE + 6 * HOUR, poor)).toMatchObject([
        { kind: "skip", reason: "insufficientFunds", dueAtSec: DUE },
      ]);
    });

    it("counts only the balance at the order's mint", () => {
      expect(
        plan([order()], DUE, { balanceMint: "https://other.example" }),
      ).toMatchObject([{ kind: "waitFunds" }]);
    });

    it("waits for an exchange rate before it can compare a fiat amount", () => {
      const fiat = order({ amount: { amount: 15_000, unit: "czk" } });
      expect(plan([fiat], DUE + HOUR)).toMatchObject([
        { kind: "waitRates", dueAtSec: DUE },
      ]);
      // 150.00 CZK at 2 000 000 CZK/BTC = 7 500 sat
      const rates: FiatRatesPerBtc = {
        brlPerBtc: 600_000,
        chfPerBtc: 90_000,
        czkPerBtc: 2_000_000,
        eurPerBtc: 100_000,
        usdPerBtc: 110_000,
      };
      expect(
        plan([fiat], DUE + HOUR, { balanceSat: 10_000, fiatRates: rates }),
      ).toMatchObject([{ kind: "run", amountSat: 7_500 }]);
    });

    it("pays a run from its funded envelope without a rate or balance", () => {
      const fiat = order({ amount: { amount: 15_000, unit: "czk" } });
      const funded: [string, number][] = [
        [recurringEnvelopeKey(fiat.id, 0), 7_400],
      ];
      expect(plan([fiat], DUE + HOUR, { balanceSat: 0, funded })).toMatchObject(
        [{ kind: "run", runIndex: 0, amountSat: 7_400 }],
      );
    });

    it("skips a failed payment once the deadline passes", () => {
      const failed = order({
        lastRunStatus: "failed",
        lastRunAtSec: DUE + 60,
      });
      expect(plan([failed], DUE + 6 * HOUR)).toMatchObject([
        { kind: "skip", reason: "failed" },
      ]);
    });
  });
});
