import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, press } from "../../test/dom";
import { render } from "../../test/render";
import { UpdateBanner } from "./UpdateBanner.native";

type UpdatesState = {
  isUpdatePending: boolean;
  downloadedUpdate?: { readonly updateId: string };
};

const updates: {
  isEnabled: boolean;
  channel: string;
  state: UpdatesState;
  useUpdates: Mock<() => UpdatesState>;
} = vi.hoisted(() => ({
  isEnabled: true,
  channel: "nightly",
  state: {
    isUpdatePending: false,
  },
  useUpdates: vi.fn(),
}));
vi.mock("expo-updates", () => ({
  get isEnabled() {
    return updates.isEnabled;
  },
  channel: updates.channel,
  useUpdates: updates.useUpdates.mockImplementation(() => updates.state),
}));

const reports = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: reports,
}));

const restart = vi.hoisted(() => ({ takeUpdateOnNextRestart: vi.fn() }));
vi.mock("../platform/restart.native", () => restart);

const renderBanner = (
  reload = vi.fn(),
  walletWorkSettled = () => Promise.resolve(),
) => {
  const base = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: {
      ...base,
      lifecycle: { ...base.lifecycle, reload, walletWorkSettled },
    },
  });
  return render(<UpdateBanner />, registry);
};

describe("a phone's UpdateBanner", () => {
  afterEach(() => {
    updates.isEnabled = true;
    updates.state = { isUpdatePending: false };
    vi.clearAllMocks();
  });

  it("offers a downloaded update and reloads into it only once running wallet work settles", async () => {
    updates.state = {
      isUpdatePending: true,
      downloadedUpdate: { updateId: "update-1" },
    };
    const reload = vi.fn();
    let settleWalletWork = () => {};
    const container = await renderBanner(
      reload,
      () => new Promise<void>((resolve) => (settleWalletWork = resolve)),
    );

    expect(reports).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "otaUpdate.pending",
        links: { otaUpdate: "update-1" },
      }),
    );
    await press(buttonNamed(container, "Update"));
    expect(reload).not.toHaveBeenCalled();

    await act(async () => settleWalletWork());
    expect(restart.takeUpdateOnNextRestart).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    expect(reports).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "otaUpdate.reloadRequested",
        links: { otaUpdate: "update-1" },
      }),
    );
    expect(container.textContent).toBe("");
  });

  it("shows nothing while no update waits", async () => {
    const container = await renderBanner();
    expect(container.textContent).toBe("");
  });

  it("stays off without reading the update state when expo-updates is disabled", async () => {
    updates.isEnabled = false;
    const container = await renderBanner();
    expect(container.textContent).toBe("");
    expect(updates.useUpdates).not.toHaveBeenCalled();
  });
});
