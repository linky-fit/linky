import { describe, expect, it } from "vitest";
import { issuerUrl } from "./mintTrust";

describe("issuer identity", () => {
  it("keeps the issuer path and normalizes trailing slashes", () => {
    expect(issuerUrl("https://MINT.test/one/")).toBe("https://mint.test/one");
    expect(issuerUrl("https://mint.test/two")).toBe("https://mint.test/two");
  });
  it.each([
    "https://name@mint.test",
    "https://mint.test?other",
    "https://mint.test/#other",
    "https://mint.minibits.cash/other",
    "http://mint.minibits.cash/Bitcoin",
  ])("does not grant trust by rewriting %s", (raw) => {
    expect(issuerUrl(raw)).toBeNull();
  });
});
