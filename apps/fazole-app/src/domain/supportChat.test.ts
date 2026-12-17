import { createId } from "@linky-fit/domain";
import { describe, expect, it } from "vitest";
import type { Withdrawal } from "./records";
import { supportRequestStatus, type SupportMessage } from "./supportChat";

const paymentMessage = (requestId: string): SupportMessage => ({
  id: "m",
  direction: "out",
  text: "{}",
  createdAtSec: 1,
  status: "sent",
  request: null,
  payment: { requestId, sats: 100 },
});

const withdrawal = (
  requestId: string,
  status: Withdrawal["status"],
): Withdrawal => ({
  id: createId<"Transaction">(),
  kind: "cashu_chat",
  status,
  target: "npub",
  amountSats: 100,
  feeSats: null,
  createdAtSec: 1,
  mintUrl: "https://mint.example",
  quoteId: null,
  invoice: null,
  operationId: null,
  error: null,
  requestId,
});

describe("a support payment request", () => {
  it("is paid once a payment naming its id is in the chat", () => {
    expect(supportRequestStatus("r1", [paymentMessage("r1")], [])).toBe("paid");
    expect(supportRequestStatus("r1", [paymentMessage("r2")], [])).toBe(
      "requested",
    );
  });

  it("follows the withdrawal paying it, and asks again once that failed", () => {
    expect(supportRequestStatus("r1", [], [withdrawal("r1", "pending")])).toBe(
      "pending",
    );
    expect(supportRequestStatus("r1", [], [withdrawal("r1", "done")])).toBe(
      "paid",
    );
    expect(supportRequestStatus("r1", [], [withdrawal("r1", "failed")])).toBe(
      "requested",
    );
  });
});
