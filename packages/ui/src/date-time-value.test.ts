import { describe, expect, it } from "vitest";
import { dateTimeFieldDate, dateTimeFieldValue } from "./date-time-value";

describe("a date-time field's value", () => {
  it("reads and writes a date alone as the local day", () => {
    const date = dateTimeFieldDate("2026-12-01", "date");
    expect([date?.getDate(), date?.getHours()]).toEqual([1, 0]);
    expect(dateTimeFieldValue(new Date(2026, 11, 1, 23, 30), "date")).toBe(
      "2026-12-01",
    );
  });

  it("reads and writes a local date and time", () => {
    const date = dateTimeFieldDate("2026-12-01T09:30", "datetime");
    expect([date?.getDate(), date?.getHours(), date?.getMinutes()]).toEqual([
      1, 9, 30,
    ]);
    expect(dateTimeFieldValue(new Date(2026, 11, 1, 9, 5), "datetime")).toBe(
      "2026-12-01T09:05",
    );
  });

  it("names no date for an empty or invalid value", () => {
    expect(dateTimeFieldDate("", "date")).toBeUndefined();
    expect(dateTimeFieldDate(undefined, "datetime")).toBeUndefined();
    expect(dateTimeFieldDate("tomorrow", "date")).toBeUndefined();
  });
});
