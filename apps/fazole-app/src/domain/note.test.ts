import { describe, expect, it } from "vitest";
import { paymentNote } from "./note";

describe("paymentNote", () => {
  it("keeps a note as one line of plain text", () => {
    expect(paymentNote("  Za kávu\n\tdíky! ☕ ")).toBe("Za kávu díky! ☕");
    expect(paymentNote("a\u0000b‮c")).toBe("a bc");
  });
});
