import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { render } from "../../test/render";
import { setBootStatus } from "../bootStatus";
import { EvoluWaitBanner } from "./EvoluWaitBanner";

const state = vi.hoisted(() => ({ hydrated: false, online: true }));

vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useAccountHydrated: () => state.hydrated,
}));
vi.mock("../platform/useOnline.web", () => ({
  useOnline: () => state.online,
}));

const WAITING = "Waiting for the Evolu relay";

describe("EvoluWaitBanner", () => {
  beforeEach(() => {
    const registry = makeTestAppRegistry();
    setBootStatus({
      _tag: "Booted",
      booted: {
        registry,
        session: { _tag: "SignedOut" },
        awaitingHydration: true,
      },
    });
    vi.useFakeTimers();
    state.hydrated = false;
    state.online = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    setBootStatus({ _tag: "Booting" });
  });

  it("shows once the account has waited for an Evolu relay a while", async () => {
    const container = await render(<EvoluWaitBanner inset={false} />);
    expect(container.textContent).not.toContain(WAITING);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      WAITING,
    );
  });

  it("stays away for an account that did not start awaiting its data", async () => {
    setBootStatus({
      _tag: "Booted",
      booted: {
        registry: makeTestAppRegistry(),
        session: { _tag: "SignedOut" },
        awaitingHydration: false,
      },
    });
    const container = await render(<EvoluWaitBanner inset={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(container.textContent).not.toContain(WAITING);
  });

  it.each([
    ["once the account has its data", { hydrated: true, online: true }],
    [
      "offline, where nothing could sync anyway",
      { hydrated: false, online: false },
    ],
  ])("stays hidden %s", async (_, given) => {
    Object.assign(state, given);
    const container = await render(<EvoluWaitBanner inset={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(container.textContent).not.toContain(WAITING);
  });
});
