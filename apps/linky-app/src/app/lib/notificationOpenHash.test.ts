// @vitest-environment jsdom
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { describe, expect, it } from "vitest";
import { readNotificationOpenTarget } from "@linky-fit/linky-core/lib/notificationOpenTarget";
import { consumeNotificationOpenDetailFromHash } from "./notificationOpenHash";

const data = {
  outerEventId: "a".repeat(64),
  recipientPubkey: makeIdentity().pubkey,
  relayHints: ["wss://attacker.example", "ws://192.168.1.1"],
};
const target = {
  outerEventId: data.outerEventId,
  recipientPubkey: data.recipientPubkey,
  senderPubkey: null,
};

describe("notification open targets", () => {
  it("retains a cold-start target but drops its relay hints and removes the hash parameter", () => {
    window.location.hash = `#contacts?${new URLSearchParams({ notificationOpen: JSON.stringify(data) })}`;
    expect(
      readNotificationOpenTarget(consumeNotificationOpenDetailFromHash()),
    ).toEqual(target);
    expect(window.location.hash).toBe("#contacts");
    expect(consumeNotificationOpenDetailFromHash()).toBeNull();
  });
});
