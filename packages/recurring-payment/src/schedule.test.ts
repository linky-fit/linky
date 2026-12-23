import { describe, expect, it } from "vitest";
import {
  decideRecurringRun,
  nextRecurringOccurrenceAfter,
  recurringDueAt,
  type RecurringScheduleState,
} from "./schedule";

const PRAGUE = "Europe/Prague";
const utc = (
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): number => Date.UTC(year, month - 1, day, hour, minute) / 1000;

// 2026 DST in Prague: starts 03-29 01:00Z (CET → CEST), ends 10-25 01:00Z.
describe("recurringSchedule", () => {
  describe("recurringDueAt", () => {
    it("adds hours to the instant regardless of zone", () => {
      const anchor = utc(2026, 3, 28, 23, 15);
      expect(
        recurringDueAt(anchor, { unit: "hour", count: 6 }, 1, PRAGUE),
      ).toBe(anchor + 6 * 3600);
      expect(
        recurringDueAt(anchor, { unit: "hour", count: 6 }, 0, PRAGUE),
      ).toBe(anchor);
    });

    it("keeps the wall clock across a DST end for weekly steps", () => {
      const anchor = utc(2026, 10, 20, 16, 30); // Tue 18:30 CEST
      expect(
        recurringDueAt(anchor, { unit: "week", count: 1 }, 1, PRAGUE),
      ).toBe(
        utc(2026, 10, 27, 17, 30), // Tue 18:30 CET
      );
    });

    it("clamps a month-end anchor per month without drifting", () => {
      const anchor = utc(2026, 1, 31, 8); // Jan 31 09:00 CET
      const monthly = { unit: "month", count: 1 } as const;
      expect(recurringDueAt(anchor, monthly, 1, PRAGUE)).toBe(
        utc(2026, 2, 28, 8),
      );
      expect(recurringDueAt(anchor, monthly, 2, PRAGUE)).toBe(
        utc(2026, 3, 31, 7),
      );
      expect(recurringDueAt(anchor, monthly, 3, PRAGUE)).toBe(
        utc(2026, 4, 30, 7),
      );
      expect(recurringDueAt(anchor, monthly, 12, PRAGUE)).toBe(
        utc(2027, 1, 31, 8),
      );
    });

    it.each([
      // 02:30 CET, then 02:30 CEST does not exist → 03:30 CEST
      ["missing", utc(2026, 3, 28, 1, 30), utc(2026, 3, 29, 1, 30)],
      // 02:30 CEST, then the second 02:30 that night, CET
      ["ambiguous", utc(2026, 10, 24, 0, 30), utc(2026, 10, 25, 1, 30)],
    ])("resolves a %s wall clock after the DST change", (_, anchor, due) => {
      expect(recurringDueAt(anchor, { unit: "day", count: 1 }, 1, PRAGUE)).toBe(
        due,
      );
    });
  });

  describe("nextRecurringOccurrenceAfter", () => {
    const anchor = utc(2026, 1, 31, 8);
    const monthly = { unit: "month", count: 1 } as const;

    it("steps past an instant that is itself a due time", () => {
      expect(
        nextRecurringOccurrenceAfter(
          anchor,
          monthly,
          utc(2026, 2, 28, 8),
          PRAGUE,
        ),
      ).toEqual({ occurrence: 2, dueAtSec: utc(2026, 3, 31, 7) });
    });

    it("stays exact far from the anchor despite the rough estimate", () => {
      const after = utc(2036, 6, 1);
      const found = nextRecurringOccurrenceAfter(
        anchor,
        monthly,
        after,
        PRAGUE,
      );
      expect(found.dueAtSec).toBe(utc(2036, 6, 30, 7));
      expect(
        recurringDueAt(anchor, monthly, found.occurrence - 1, PRAGUE),
      ).toBeLessThanOrEqual(after);
    });
  });

  describe("decideRecurringRun", () => {
    const anchor = utc(2026, 1, 1, 8); // daily 09:00 CET
    const base: RecurringScheduleState = {
      anchorAtSec: anchor,
      interval: { unit: "day", count: 1 },
      timeZone: PRAGUE,
      nextDueAtSec: anchor,
      runCount: 0,
      pausedAtSec: null,
    };

    it("pays once and counts the due times that passed meanwhile", () => {
      expect(decideRecurringRun(base, utc(2026, 1, 4, 11))).toEqual({
        kind: "due",
        dueAtSec: anchor,
        missedCount: 3, // Jan 2, 3, 4 are skipped
      });
    });

    it("reports paused before anything else", () => {
      expect(
        decideRecurringRun({ ...base, pausedAtSec: anchor }, utc(2026, 2, 1)),
      ).toEqual({ kind: "paused" });
    });
  });
});
