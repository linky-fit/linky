import { describe, expect, it } from "vitest";
import { parseLinkauthLink } from "../signer/index.js";
import { AUDIENCE, CALLBACK, NONCE } from "../testing/fixtures.js";
import { linkauthLinks } from "./links.js";
import type { LinkauthLinksOptions } from "./links.js";

const links = (options: Partial<LinkauthLinksOptions> = {}) =>
  linkauthLinks({
    audience: AUDIENCE,
    nonce: NONCE,
    callbackUrl: CALLBACK,
    ...options,
  });

describe("linkauthLinks", () => {
  it("builds a same-device link with the callback and a QR link without", () => {
    const { openUrl, qrUrl } = links();
    expect(openUrl.startsWith("https://app.linky.fit/#linkauth?")).toBe(true);
    expect(parseLinkauthLink(openUrl)).toEqual({
      audience: AUDIENCE,
      nonce: NONCE,
      callback: CALLBACK,
    });
    expect(qrUrl.startsWith("https://app.linky.fit/#linkauth?")).toBe(true);
    expect(parseLinkauthLink(qrUrl)).toEqual({
      audience: AUDIENCE,
      nonce: NONCE,
      callback: null,
    });
    expect(qrUrl).not.toContain("cb=");
  });

  it.each([
    [
      "a callback on another origin",
      { callbackUrl: "https://evil.example/cb" },
    ],
    [
      "an http audience",
      {
        audience: "http://shop.example",
        callbackUrl: "http://shop.example/cb",
      },
    ],
    ["a callback with a query", { callbackUrl: `${CALLBACK}?next=1` }],
    ["a short nonce", { nonce: "abc" }],
  ])("throws for %s", (_name, override) => {
    expect(() => links(override)).toThrow(TypeError);
  });
});
