import { describe, expect, it } from "vitest";
import { readNotificationOpenData } from "./notificationOpen";

describe("notification open payload", () => {
  it("extracts data from a Capacitor iOS notification action", () => {
    const data = {
      outerEventId: "outer-event",
      recipientPubkey: "recipient",
      senderPubkey: "sender",
    };

    expect(
      readNotificationOpenData({
        actionId: "tap",
        notification: { data },
      }),
    ).toEqual(data);
  });

  it("parses JSON-encoded native notification data", () => {
    expect(
      readNotificationOpenData({
        notification: {
          data: JSON.stringify({
            outerEventId: "outer-event",
            relayHints: JSON.stringify(["wss://relay.example"]),
          }),
        },
      }),
    ).toEqual({
      outerEventId: "outer-event",
      relayHints: JSON.stringify(["wss://relay.example"]),
    });
  });
});
