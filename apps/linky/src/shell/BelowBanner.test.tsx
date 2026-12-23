import { act, useState } from "react";
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { BelowBanner } from "./BelowBanner";

// Tamagui measures layout through this observer, which jsdom lacks, and checks for it on import.
vi.hoisted(() => {
  type Report = (
    entries: ReadonlyArray<{ target: Element; boundingClientRect: DOMRect }>,
  ) => void;
  class RectObserver {
    private readonly targets: Element[] = [];
    private readonly report: Report;
    constructor(report: Report) {
      this.report = report;
    }
    observe(target: Element) {
      if (this.targets.push(target) > 1) return;
      queueMicrotask(() =>
        this.report(
          this.targets.splice(0).map((observed) => ({
            target: observed,
            boundingClientRect: observed.getBoundingClientRect(),
          })),
        ),
      );
    }
    unobserve() {}
    disconnect() {}
  }
  Object.assign(globalThis, { IntersectionObserver: RectObserver });
});

let mounts = 0;

// The banners showing after each press.
const steps: ReadonlyArray<{
  readonly call?: string;
  readonly update?: string;
}> = [
  {},
  { update: "Update" },
  { call: "Call", update: "Update" },
  { call: "Call" },
  {},
];

const Screen = () => {
  const [mountId] = useState(() => mounts++);
  return (
    <p data-testid="screen">
      mount {mountId} top {useSafeAreaInsets().top}
    </p>
  );
};

function App() {
  const [step, setStep] = useState(0);
  const { call, update } = steps[step] ?? {};
  return (
    <SafeAreaInsetsContext.Provider
      value={{ top: 47, right: 0, bottom: 0, left: 0 }}
    >
      <BelowBanner banner={call && <p>{call}</p>}>
        <BelowBanner banner={update && <p>{update}</p>}>
          <Screen />
          <button onClick={() => setStep(step + 1)}>Next</button>
        </BelowBanner>
      </BelowBanner>
    </SafeAreaInsetsContext.Provider>
  );
}

// jsdom lays nothing out: an element with text counts as 60 points tall.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return new DOMRect(0, 0, 375, this.textContent ? 60 : 0);
    },
  );
});

afterEach(() => void vi.restoreAllMocks());

it("takes the top inset from the mounted screen only while a banner shows", async () => {
  const view = await render(<App />);
  for (const banners of steps) {
    const top = Object.keys(banners).length > 0 ? 0 : 47;
    await vi.waitFor(async () => {
      await act(() => sleep(50));
      expect(byTestId(view, "screen")?.textContent).toBe(`mount 0 top ${top}`);
    });
    await press(buttonNamed(view, "Next"));
  }
});
