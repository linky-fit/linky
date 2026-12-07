import { describe, expect, it } from "vitest";
import { buildPushNotificationTitle } from "./pushNotificationTitle";

describe("safe notification names", () => {
  it("sanitizes fallback titles and identity labels", () => {
    expect(
      buildPushNotificationTitle({ title: "Bank\u202e\n support\u200b" }),
    ).toBe("Bank support");
    expect(buildPushNotificationTitle({ title: "\u200b" })).toBe("Linky");
    expect(
      buildPushNotificationTitle({ recipientIdentifier: "Ali\u202ece" }),
    ).toBe("Linky - Alice");
  });
});
