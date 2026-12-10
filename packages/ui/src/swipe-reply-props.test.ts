import { describe, expect, test } from "vitest";
import { swipeReplyThreshold, swipeReplyTravel } from "./swipe-reply-props";

describe("swipeReplyTravel", () => {
  test("never moves left on negative drag", () => {
    expect(swipeReplyTravel(0)).toBe(0);
    expect(swipeReplyTravel(-12)).toBe(0);
    expect(swipeReplyTravel(-200)).toBe(0);
  });

  test("follows the finger 1:1 up to the reply threshold", () => {
    expect(swipeReplyTravel(20)).toBe(20);
    expect(swipeReplyTravel(swipeReplyThreshold)).toBe(swipeReplyThreshold);
  });

  test("applies bounded rubber-band resistance past the threshold", () => {
    const justPast = swipeReplyTravel(swipeReplyThreshold + 10);
    const farPast = swipeReplyTravel(swipeReplyThreshold + 200);
    expect(justPast).toBeGreaterThan(swipeReplyThreshold);
    expect(justPast).toBeLessThan(swipeReplyThreshold + 10);
    expect(farPast).toBeGreaterThan(justPast);
    expect(farPast).toBeLessThan(swipeReplyThreshold + 20);
  });
});
