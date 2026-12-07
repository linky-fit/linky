import { canOperatorMove, type OperatorTransferStatus } from "./status";

describe("operator status moves", () => {
  it.each<[OperatorTransferStatus | null, OperatorTransferStatus, boolean]>([
    [null, "accepted", true],
    ["fundsSeen", "refunded", true],
    ["fundsReceived", "completed", true],
    [null, "fundsSeen", false],
    ["fundsReceived", "cancelled", false],
  ])("%s -> %s allowed: %s", (from, to, allowed) => {
    expect(canOperatorMove(from, to)).toBe(allowed);
  });
});
