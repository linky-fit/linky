import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { act, useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const keyTable = vi.hoisted(() => ({ mounted: false }));

vi.mock("@linky-fit/linky-core/react/beacon/useBeaconController", () => ({
  useBeaconController: () => ({ contacts: [], secretKey: new Uint8Array(32) }),
  useBeaconKeyTable: () =>
    useEffect(() => {
      keyTable.mounted = true;
      return () => void (keyTable.mounted = false);
    }, []),
}));
vi.mock("../navigation/navigate", () => ({
  useNavigate: () => ({ push: () => {} }),
}));

const { BeaconController } = await import("./BeaconController");
const { stopBeaconBeforeIdentityChange } = await import("./identityChange");

describe("BeaconController", () => {
  it("drops the key table, and its pending update, once an identity change begins", async () => {
    await render(<BeaconController />);
    expect(keyTable.mounted).toBe(true);

    await act(async () => {
      await stopBeaconBeforeIdentityChange(memoryKv().kv);
    });
    expect(keyTable.mounted).toBe(false);
  });
});
