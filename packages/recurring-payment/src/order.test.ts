import { describe, expect, it } from "vitest";
import {
  readRecurringPaymentOrder,
  readRecurringRunRef,
  recurringEnvelopeKey,
  recurringRunDetails,
} from "./order";
import {
  DUE,
  recurringColumnsFixture,
  recurringOrderFixture,
  recurringPaymentIdFor,
} from "./testing/orders";

describe("readRecurringPaymentOrder", () => {
  it("reads a payment", () => {
    expect(readRecurringPaymentOrder(recurringColumnsFixture())).toEqual(
      recurringOrderFixture(),
    );
  });

  it("keeps a fiat amount in its own unit and the Lightning rail", () => {
    const order = readRecurringPaymentOrder(
      recurringColumnsFixture({
        amount: 15_050,
        unit: "czk",
        rail: "lightning",
      }),
    );
    expect(order?.amount).toEqual({ amount: 15_050, unit: "czk" });
    expect(order?.rail).toBe("lightning");
  });

  it("ignores a blank zone and an unknown run status", () => {
    const order = readRecurringPaymentOrder(
      recurringColumnsFixture({
        lastRunStatus: "teleported",
        timeZone: "  ",
      }),
    );
    expect(order?.lastRunStatus).toBeNull();
    expect(order?.schedule.timeZone).toBeNull();
  });

  it.each([
    ["unknown interval unit", { intervalUnit: "fortnight" }],
    ["unknown rail", { rail: "pigeon" }],
    ["progress that is not JSON", { progress: "3" }],
    ["progress without a due time", { progress: '{"runCount":3}' }],
  ])("rejects a row with %s", (_label, overrides) => {
    expect(
      readRecurringPaymentOrder(recurringColumnsFixture(overrides)),
    ).toBeNull();
  });
});

describe("run references", () => {
  const run = {
    recurringPaymentId: recurringPaymentIdFor("rp-1"),
    dueAtSec: DUE,
  };

  it("round-trips through transaction details", () => {
    expect(recurringRunDetails(run)).toEqual({
      recurringPaymentId: recurringPaymentIdFor("rp-1"),
      recurringDueAtSec: DUE,
    });
    expect(recurringRunDetails(null)).toEqual({});
    expect(readRecurringRunRef(recurringRunDetails(run))).toEqual(run);
    expect(readRecurringRunRef({ requestId: "x" })).toBeNull();
    expect(
      readRecurringRunRef({
        recurringPaymentId: "not an id",
        recurringDueAtSec: DUE,
      }),
    ).toBeNull();
    expect(readRecurringRunRef(null)).toBeNull();
  });
});

describe("recurringEnvelopeKey", () => {
  it("names a run by its payment and its number", () => {
    const id = recurringPaymentIdFor("rp-1");
    expect(recurringEnvelopeKey(id, 3)).toBe(`recurring:${id}:3`);
  });
});
