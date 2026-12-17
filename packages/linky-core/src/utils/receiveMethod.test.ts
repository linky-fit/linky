import { describe, expect, it } from "vitest";
import { receiveQrModes } from "./receiveMethod";

describe("receiveQrModes", () => {
  it("cycles in the fixed order from the user's receive method", () => {
    expect(receiveQrModes("universal")).toEqual([
      "universal",
      "cashu",
      "lightning",
      "animated-cashu",
    ]);
    expect(receiveQrModes("lightning")).toEqual([
      "lightning",
      "animated-cashu",
      "universal",
      "cashu",
    ]);
  });
});
