import { describe, expect, it } from "vitest";
import { NO_SCAN_CAMERA, nextScanCamera } from "./scanState";

describe("nextScanCamera", () => {
  it("cycles from the camera in use to the next and back to the first", () => {
    const choice = { ids: ["a", "b", "c"], current: "b", preferred: null };
    expect(nextScanCamera(choice).preferred).toBe("c");
    expect(nextScanCamera({ ...choice, current: "c" }).preferred).toBe("a");
    expect(nextScanCamera({ ...choice, current: null }).preferred).toBe("a");
  });

  it("leaves a single camera alone", () => {
    const one = { ...NO_SCAN_CAMERA, ids: ["a"], current: "a" };
    expect(nextScanCamera(one)).toBe(one);
  });
});
