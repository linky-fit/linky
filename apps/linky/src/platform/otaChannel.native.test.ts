import { describe, expect, it, vi } from "vitest";
import { followedOtaChannel, followOtaChannel } from "./otaChannel.native";

const native = vi.hoisted(() => ({
  setUpdateRequestHeadersOverride: vi.fn(),
  report: vi.fn(),
}));
vi.mock("expo-updates", () => ({
  channel: "nightly",
  setUpdateRequestHeadersOverride: native.setUpdateRequestHeadersOverride,
}));
vi.mock("expo-constants", () => ({
  default: {
    expoConfig: {
      updates: {
        requestHeaders: {
          "expo-app-id": "app-1",
          "expo-channel-name": "nightly",
          "xprem-branch": "",
        },
      },
    },
  },
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: native.report,
}));

describe("followOtaChannel", () => {
  it("asks for the picked channel and keeps the build's other request headers, which the override replaces", () => {
    expect(followedOtaChannel()).toBe("nightly");

    followOtaChannel("production");

    expect(native.setUpdateRequestHeadersOverride).toHaveBeenCalledWith({
      "expo-app-id": "app-1",
      "expo-channel-name": "production",
      "xprem-branch": "",
    });
    expect(followedOtaChannel()).toBe("production");
    expect(native.report).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "otaUpdate.channelChanged",
        payload: { from: "nightly", to: "production" },
      }),
    );
  });
});
