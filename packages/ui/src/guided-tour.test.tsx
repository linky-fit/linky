import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { GuidedTour } from "./guided-tour";

const tour = (step: number) => {
  const back = vi.fn();
  const next = vi.fn();
  const skip = vi.fn();
  const element = (
    <GuidedTour
      title="Top up"
      description="Tap Top up to add funds."
      step={step}
      total={3}
      target={{ top: 100, left: 20, width: 120, height: 48 }}
      back={{ label: "Back", onPress: back }}
      next={{ label: "Next", onPress: next }}
      skip={{ label: "Skip", onPress: skip }}
      adaptive
    />
  );
  return { back, element, next, skip };
};

const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === name,
  );

describe("GuidedTour", () => {
  it("announces the explanation in a focusable live region", async () => {
    await render(tour(2).element);
    const explanation = document.querySelector("[aria-live=polite]");
    expect(explanation?.textContent).toContain("Top up");
    expect(explanation?.textContent).toContain("Tap Top up to add funds.");
    expect(explanation?.textContent).toContain("2 / 3");
    expect(explanation?.getAttribute("tabindex")).toBe("0");
  });

  it("goes back, on and away, with back unavailable on the first step", async () => {
    const first = tour(1);
    await render(first.element);
    expect(button("Back")?.disabled).toBe(true);
    await act(async () => button("Next")?.click());
    await act(async () => button("Skip")?.click());
    expect(first.next).toHaveBeenCalledTimes(1);
    expect(first.skip).toHaveBeenCalledTimes(1);
  });
});
