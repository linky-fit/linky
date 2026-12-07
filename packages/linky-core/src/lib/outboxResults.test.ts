import {
  ChatMessageReceipt,
  ClientId,
  OutboxJobFailed,
  OutboxJobId,
  OutboxJobSucceeded,
  OutboxRef,
  PaymentTelemetryReceipt,
  ReactionReceipt,
  RelayUrl,
  RumorId,
  UnixSeconds,
  WrapDelivery,
  WrapId,
} from "@linky-fit/linkstr";
import type { OutboxReceipt, OutboxResult } from "@linky-fit/linkstr";
import { describe, expect, it, vi } from "vitest";
import { applyOutboxResult } from "./outboxResults";

const rumorId = RumorId.make("ab".repeat(32));
const selfWrapId = WrapId.make("cd".repeat(32));
const delivery = (wrapId: WrapId): WrapDelivery =>
  new WrapDelivery({
    wrapId,
    acceptedBy: [RelayUrl.make("wss://relay.test")],
    rejectedBy: [],
  });
const copies = {
  rumorId,
  clientId: ClientId.make("client-1"),
  sentAt: UnixSeconds.make(1_700_000_000),
  selfCopy: delivery(selfWrapId),
  recipientCopy: delivery(WrapId.make("ef".repeat(32))),
};

const succeeded = (ref: string, receipt: OutboxReceipt): OutboxResult =>
  new OutboxJobSucceeded({
    jobId: OutboxJobId.make("job"),
    ref: OutboxRef.make(ref),
    receipt,
  });

const apply = (result: OutboxResult) => {
  const targets = {
    updateLocalNostrMessage: vi.fn(),
    updateLocalNostrReaction: vi.fn(),
  };
  applyOutboxResult(result, targets);
  return targets;
};

describe("applyOutboxResult", () => {
  it("marks the message row sent from a ChatMessageReceipt", () => {
    const targets = apply(
      succeeded("message:row-2", new ChatMessageReceipt(copies)),
    );
    expect(targets.updateLocalNostrMessage).toHaveBeenCalledWith("row-2", {
      rumorId,
      status: "sent",
      wrapId: selfWrapId,
    });
    expect(targets.updateLocalNostrReaction).not.toHaveBeenCalled();
  });

  it("ignores telemetry receipts, failed jobs, and foreign refs", () => {
    const { rumorId: id, clientId, sentAt, recipientCopy } = copies;
    const telemetry = new PaymentTelemetryReceipt({
      rumorId: id,
      clientId,
      sentAt,
      recipientCopy,
    });
    const failed = new OutboxJobFailed({
      jobId: OutboxJobId.make("job"),
      ref: OutboxRef.make("reaction:row-4"),
      reason: "unexpected-error",
      detail: "boom",
    });
    for (const result of [
      succeeded("message:row-4", telemetry),
      failed,
      succeeded("telemetry:row-4", new ReactionReceipt(copies)),
    ]) {
      const targets = apply(result);
      expect(targets.updateLocalNostrMessage).not.toHaveBeenCalled();
      expect(targets.updateLocalNostrReaction).not.toHaveBeenCalled();
    }
  });
});
