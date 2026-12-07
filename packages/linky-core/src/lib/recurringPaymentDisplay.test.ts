import { describe, expect, it } from "vitest";
import {
  dateTimeLocalToEpoch,
  epochToDateTimeLocal,
} from "./recurringPaymentDisplay";

describe("recurringPaymentDisplay", () => {
  it("round-trips a datetime-local value through epoch seconds", () => {
    const local = "2026-03-29T09:30";
    const epoch = dateTimeLocalToEpoch(local);
    expect(epoch).not.toBeNull();
    expect(epochToDateTimeLocal(epoch ?? 0)).toBe(local);
  });
});
