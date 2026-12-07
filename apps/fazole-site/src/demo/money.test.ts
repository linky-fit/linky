import { describe, expect, it } from "vitest";
import { withTip } from "./money";
import { demoSpd } from "./qr";

describe("demo money", () => {
  it("charges the tip on top and rounds percentages to whole haléře", () => {
    expect(withTip(12_550, { kind: "percent", percent: 5 })).toEqual({
      totalHalere: 13_178,
      tipHalere: 628,
    });
    expect(withTip(25_000, { kind: "fixed", tipHalere: 2_000 })).toEqual({
      totalHalere: 27_000,
      tipHalere: 2_000,
    });
    expect(withTip(25_000, { kind: "none" })).toEqual({
      totalHalere: 25_000,
      tipHalere: null,
    });
  });

  it("builds the bank QR payload for the account, like the app's", () => {
    expect(demoSpd(125_050, "1234567890", "Kavárna U Lípy")).toBe(
      "SPD*1.0*ACC:CZ5606000000000283078181*AM:1250.50*CC:CZK*X-VS:1234567890*MSG:Kavárna U Lípy",
    );
  });
});
