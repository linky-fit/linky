import { describe, expect, it } from "vitest";
import { gravityYToElevationDeg, nextTopDownState } from "./topDownTilt";

describe("top-down tilt", () => {
  it("maps gravity along the screen axis to the top edge elevation", () => {
    expect(gravityYToElevationDeg(9.81)).toBeCloseTo(90);
    expect(gravityYToElevationDeg(0)).toBeCloseTo(0);
    expect(gravityYToElevationDeg(-9.81)).toBeCloseTo(-90);
    expect(gravityYToElevationDeg(-20)).toBeCloseTo(-90);
  });

  it("enters only past the deep threshold and leaves near horizontal", () => {
    expect(nextTopDownState(false, -30)).toBe(false);
    expect(nextTopDownState(false, -35)).toBe(true);
    expect(nextTopDownState(true, -20)).toBe(true);
    expect(nextTopDownState(true, -10)).toBe(false);
  });
});
