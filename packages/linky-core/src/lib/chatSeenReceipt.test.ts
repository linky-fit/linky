import { describe, expect, it } from "vitest";
import { resolveSeenReceiptAdvance } from "./chatSeenReceipt";
import type { ConversationReadTimes } from "./chatUnread";

const times = (
  overrides: Partial<ConversationReadTimes> = {},
): ConversationReadTimes => ({
  newestAnyAtSec: 1_700_000_050,
  newestIncomingAtSec: 1_700_000_040,
  newestOutgoingAtSec: 1_700_000_050,
  ...overrides,
});

const ENABLED_AT_SEC = 1_600_000_000;

describe("resolveSeenReceiptAdvance", () => {
  it("reports the newest message time when there is unreported incoming", () => {
    expect(resolveSeenReceiptAdvance(times(), 0, ENABLED_AT_SEC)).toBe(
      1_700_000_050,
    );
  });

  it("returns null while the toggle is off", () => {
    expect(resolveSeenReceiptAdvance(times(), 0, 0)).toBeNull();
  });

  it("returns null when incoming predates the enable baseline", () => {
    expect(
      resolveSeenReceiptAdvance(times(), 0, times().newestIncomingAtSec),
    ).toBeNull();
  });
});
