import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { profileShareOverlayOpenAtom } from "@linky-fit/linky-core/state/shell/overlays";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const sensors = vi.hoisted(() => ({
  allowed: true,
  listeners: new Set<(gravityY: number) => void>(),
}));

vi.mock("../platform/motionSensors", () => ({
  subscribeGravityY: (listener: (gravityY: number) => void) => {
    sensors.listeners.add(listener);
    return () => sensors.listeners.delete(listener);
  },
  useMotionSensorsAllowed: () => sensors.allowed,
}));
vi.mock("../navigation/navigate", () => ({
  useReadCurrentRoute: () => () => ({ kind: "contacts" }),
}));

const { TiltShareWatcher } = await import("./TiltShareWatcher");

afterEach(() => {
  sensors.allowed = true;
  sensors.listeners.clear();
});

describe("TiltShareWatcher", () => {
  it("shows the contact card while the phone is held top-down", async () => {
    const registry = makeTestAppRegistry();
    await render(<TiltShareWatcher />, registry);
    await act(async () => sensors.listeners.forEach((emit) => emit(-9)));
    expect(registry.get(profileShareOverlayOpenAtom)).toBe(true);
  });

  it("reads no sensor while the platform does not allow it, as a phone app in the background", async () => {
    sensors.allowed = false;
    await render(<TiltShareWatcher />, makeTestAppRegistry());
    expect(sensors.listeners.size).toBe(0);
  });
});
