// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { supportsDeviceMotion } from "./motionSensors";

const originalMaxTouchPoints = Object.getOwnPropertyDescriptor(
  navigator,
  "maxTouchPoints",
);
const originalMatchMedia = window.matchMedia;

const stubTouch = (points: number, coarse: boolean) => {
  Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: points,
  });
  window.matchMedia = vi.fn().mockReturnValue({ matches: coarse });
};

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalMaxTouchPoints) {
    Object.defineProperty(navigator, "maxTouchPoints", originalMaxTouchPoints);
  }
  window.matchMedia = originalMatchMedia;
});

describe("supportsDeviceMotion", () => {
  it("hides tilt on desktop browsers without touch, even when requestPermission exists", () => {
    vi.stubGlobal("DeviceMotionEvent", { requestPermission: vi.fn() });
    stubTouch(0, false);
    expect(supportsDeviceMotion()).toBe(false);
  });

  it("shows tilt on touch mobile browsers", () => {
    vi.stubGlobal("DeviceMotionEvent", function DeviceMotionEvent() {});
    stubTouch(5, true);
    expect(supportsDeviceMotion()).toBe(true);
  });
});
