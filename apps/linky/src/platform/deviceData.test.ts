// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { finishPendingSignOut } from "./deviceData";

describe("finishPendingSignOut in a browser", () => {
  it("with nothing pending, follows a sign-out another tab starts", async () => {
    const onSignOutElsewhere = vi.fn();

    await expect(finishPendingSignOut(onSignOutElsewhere)).resolves.toBe(false);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "linky.logoutPending",
        newValue: "1",
      }),
    );

    expect(onSignOutElsewhere).toHaveBeenCalledTimes(1);
  });
});
