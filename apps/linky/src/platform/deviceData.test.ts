// @vitest-environment jsdom
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";
import { finishPendingSignOut } from "./deviceData";

describe("finishPendingSignOut in a browser", () => {
  it("with nothing pending, follows a sign-out another tab starts", async () => {
    const ports = testPlatformPorts();
    const reload = vi.fn();

    await expect(
      finishPendingSignOut({
        ...ports,
        lifecycle: { ...ports.lifecycle, reload },
      }),
    ).resolves.toBe("none");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "linky.logoutPending",
        newValue: "1",
      }),
    );

    expect(reload).toHaveBeenCalledTimes(1);
  });
});
