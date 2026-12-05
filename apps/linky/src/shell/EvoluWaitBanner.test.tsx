import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { EvoluWaitBanner } from "./EvoluWaitBanner";

const state = vi.hoisted(() => ({
  hydrated: false,
  online: true,
  storeOpen: true,
}));

// A store whose hydration the real `useHydrated` reads.
vi.mock("@linky-fit/linky-core/state/session/store", async (importOriginal) => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { Effect } = await import("effect");
  return {
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/session/store")
    >()),
    linkyStoreAtom: Atom.make(() =>
      state.storeOpen
        ? AsyncResult.success({
            hydrated: Effect.sync(() => state.hydrated),
            subscribeHydration: () => () => {},
          })
        : AsyncResult.initial(),
    ),
  };
});
vi.mock("../platform/useOnline.web", () => ({
  useOnline: () => state.online,
}));

const WAITING = "Waiting for the Evolu relay";

const shownAfter = async (ms: number) => {
  const container = await render(<EvoluWaitBanner inset={false} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  return container.textContent?.includes(WAITING) ?? false;
};

describe("EvoluWaitBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(state, { hydrated: false, online: true, storeOpen: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows on any launch whose account waits a while for an Evolu relay, a later one included", async () => {
    expect(await shownAfter(3_000)).toBe(true);
  });

  it("does not flash on a start that hydrates within its delay", async () => {
    expect(await shownAfter(2_900)).toBe(false);
  });

  it("never renders the line for an account that already has its data", async () => {
    state.hydrated = true;
    const inserted: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node.textContent?.includes(WAITING))
            inserted.push(node.textContent);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    await shownAfter(10_000);
    observer.disconnect();
    expect(inserted).toEqual([]);
  });

  it.each([
    ["once the account has its data", { hydrated: true }],
    ["offline, where nothing could sync anyway", { online: false }],
    ["while the store is not open", { storeOpen: false }],
  ])("stays hidden %s", async (_, given) => {
    Object.assign(state, given);
    expect(await shownAfter(10_000)).toBe(false);
  });
});
