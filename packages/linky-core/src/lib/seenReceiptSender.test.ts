import { expect, it, vi } from "vitest";
import { makeSeenReceiptSender } from "./seenReceiptSender";
import type { SeenWindow } from "./observedReadState";

const incoming = (id: string, createdAtSec: number) => ({
  id,
  createdAtSec,
  direction: "in" as const,
});

function setup() {
  const confirmed: SeenWindow[] = [];
  const publish = vi.fn<(window: SeenWindow | null) => void>();
  const sender = makeSeenReceiptSender({
    confirmed: () => confirmed,
    record: (window) => confirmed.push(window),
    send: async (windowNow) => {
      publish(windowNow());
      return true;
    },
    schedule: () => {
      throw new Error("Unexpected retry");
    },
  });
  return { sender, publish };
}

it("never includes an unseen message in the same second or one before opt-in", () => {
  const { sender, publish } = setup();
  const messages = [
    incoming("before", 9),
    incoming("one", 20),
    incoming("two", 20),
  ];
  sender.update({
    messages,
    observedIds: new Set(["before", "one"]),
    sinceSec: 10,
  });
  expect(publish).not.toHaveBeenCalled();
  sender.update({
    messages,
    observedIds: new Set(["one", "two"]),
    sinceSec: 10,
  });
  expect(publish).toHaveBeenCalledWith({ sinceSec: 10, seenUpToSec: 20 });
});
