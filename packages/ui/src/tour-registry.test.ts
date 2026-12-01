import { describe, expect, it } from "vitest";
import {
  firstOnScreen,
  makeTourTargetRegistry,
  tourCardPlacement,
  tourHighlight,
} from "./tour-registry";

const phone = { width: 390, height: 844 };
const rect = (top: number, left = 20, width = 100, height = 40) => ({
  top,
  left,
  width,
  height,
});

describe("makeTourTargetRegistry", () => {
  it("lists the elements registered under a name until each removes itself", () => {
    const registry = makeTourTargetRegistry();
    const first = {};
    const second = {};
    const removeFirst = registry.add("contact-card", first);
    registry.add("contact-card", second);
    registry.add("open-wallet", {});
    expect(registry.nodes("contact-card")).toEqual([first, second]);
    removeFirst();
    expect(registry.nodes("contact-card")).toEqual([second]);
    expect(registry.nodes("chat-input")).toEqual([]);
  });
});

describe("firstOnScreen", () => {
  it("takes the topmost element that is on screen", () => {
    expect(
      firstOnScreen([rect(300), null, rect(100), rect(-80)], phone),
    ).toEqual(rect(100));
  });

  it("finds nothing when every element is off screen or collapsed", () => {
    expect(
      firstOnScreen([rect(900), rect(-60), rect(100, 20, 0, 0), null], phone),
    ).toBeNull();
  });
});

describe("tourHighlight", () => {
  it("pads the element and keeps the highlight inside the window", () => {
    expect(tourHighlight(rect(100), phone)).toEqual({
      top: 92,
      left: 12,
      width: 116,
      height: 56,
    });
    expect(tourHighlight(rect(0, 0, 390, 844), phone)).toEqual({
      top: 8,
      left: 8,
      width: 374,
      height: 828,
    });
  });
});

describe("tourCardPlacement", () => {
  it("puts the card on the half away from the target, no taller than the room left", () => {
    const below = tourCardPlacement(rect(700), phone.height);
    expect(below.edge).toEqual({ top: 48 });
    expect(below.maxHeight).toBe(844 / 2);
    const above = tourCardPlacement(rect(100), phone.height);
    expect(above.edge).toEqual({ bottom: 84 });
    expect(above.maxHeight).toBe(844 / 2);
    expect(tourCardPlacement(rect(300), phone.height).maxHeight).toBe(
      844 - 84 - 340 - 12,
    );
  });

  it("sits above the on-screen keyboard, away from a target above it", () => {
    const placement = tourCardPlacement(rect(200), phone.height, 336);
    expect(placement.edge).toEqual({ bottom: 348 });
    expect(placement.maxHeight).toBe(244);
    expect(tourCardPlacement(rect(400), phone.height, 336).edge).toEqual({
      top: 48,
    });
  });

  it("keeps half the window for the card when the target leaves no room", () => {
    expect(
      tourCardPlacement(rect(60, 0, 390, 700), phone.height).maxHeight,
    ).toBe(844 / 2 - 48);
  });
});
