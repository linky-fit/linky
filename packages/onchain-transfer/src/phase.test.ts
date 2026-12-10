import { createId } from "@linky-fit/domain";
import type { OnchainTransferDirection } from "./constants";
import type { OnchainTransferUpdate } from "./messages";
import {
  canUserCancel,
  onchainTransferPhase,
  type OnchainTransferPhase,
} from "./phase";
import type { OperatorTransferStatus } from "./status";

const update = (
  status: OperatorTransferStatus,
  receivedAmount?: number,
  confirmations?: number,
): OnchainTransferUpdate => ({
  v: 1,
  type: "update",
  transferId: createId<"OnchainTransfer">(),
  revision: 1,
  status,
  fee: 1_000,
  sendAmount: 101_000,
  ...(receivedAmount === undefined ? {} : { receivedAmount }),
  ...(confirmations === undefined ? {} : { confirmations }),
});

const phase = (
  direction: OnchainTransferDirection,
  status: OperatorTransferStatus | null,
  options: {
    readonly cancelled?: boolean;
    readonly sent?: boolean;
    readonly requestPaid?: boolean;
    readonly receivedAmount?: number;
    readonly confirmations?: number;
    readonly payoutTxid?: string;
  } = {},
): OnchainTransferPhase =>
  onchainTransferPhase({
    direction,
    update:
      status === null
        ? null
        : update(status, options.receivedAmount, options.confirmations),
    userCancelledAtSec: options.cancelled === true ? 1_000 : null,
    sentAtSec: options.sent === true ? 900 : null,
    requestPaid: options.requestPaid ?? false,
    payoutTxid: options.payoutTxid ?? null,
  });

describe("onchainTransferPhase of a send", () => {
  it("is cancelled by the user only while nothing was sent", () => {
    expect(phase("send", null, { cancelled: true })).toBe("cancelled");
    expect(phase("send", null, { cancelled: true, sent: true })).toBe("sent");
    expect(phase("send", "accepted", { cancelled: true })).toBe("cancelled");
    expect(phase("send", "accepted", { cancelled: true, sent: true })).toBe(
      "sent",
    );
    expect(phase("send", "fundsReceived", { cancelled: true })).toBe("sent");
  });
});

describe("onchainTransferPhase of a receive", () => {
  it("waits for the ecash while only the operator says the transfer completed", () => {
    expect(phase("receive", "completed")).toBe("waitingForEcash");
  });

  it("is cancelled by the user only before a deposit is seen", () => {
    expect(phase("receive", null, { cancelled: true })).toBe("cancelled");
    expect(phase("receive", "accepted", { cancelled: true })).toBe("cancelled");
    expect(phase("receive", "fundsSeen", { cancelled: true })).toBe(
      "depositSeen",
    );
    expect(phase("receive", "fundsReceived", { cancelled: true })).toBe(
      "waitingForEcash",
    );
  });
});

describe("canUserCancel", () => {
  const phases: ReadonlyArray<OnchainTransferPhase> = [
    "waitingForDetails",
    "readyToSend",
    "sent",
    "awaitingDeposit",
    "depositSeen",
    "depositConfirming",
    "shortDeposit",
    "waitingForEcash",
    "completed",
    "denied",
    "cancelled",
    "refunded",
  ];

  it("allows withdrawing only before funds move", () => {
    expect(phases.filter(canUserCancel)).toEqual([
      "waitingForDetails",
      "readyToSend",
      "awaitingDeposit",
    ]);
  });
});
