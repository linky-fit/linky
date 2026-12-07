import { describe, expect, it } from "vitest";
import {
  buildOwnProfileShareUrl,
  buildProfileShareUrl,
  parseProfileShareUrl,
} from "./profileShareUrl";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";

describe("parseProfileShareUrl", () => {
  it("reads the npub out of a shared profile link", () => {
    expect(parseProfileShareUrl(buildProfileShareUrl(NPUB))).toEqual({
      kind: "npub",
      npub: NPUB,
    });
    expect(
      parseProfileShareUrl(` HTTPS://WWW.LINKY.FIT/P/${NPUB.toUpperCase()}/ `),
    ).toEqual({ kind: "npub", npub: NPUB });
    expect(
      parseProfileShareUrl(`https://linky.fit/p/${NPUB}?utm=chat#x`),
    ).toEqual({ kind: "npub", npub: NPUB });
  });

  it("reads a claimed name as its linky.fit identifier", () => {
    expect(parseProfileShareUrl("https://linky.fit/p/Dave")).toEqual({
      kind: "name",
      identifier: "dave@linky.fit",
    });
  });

  it("rejects other hosts, malformed npubs and names", () => {
    expect(parseProfileShareUrl(`https://evil.example/p/${NPUB}`)).toBeNull();
    expect(parseProfileShareUrl("https://linky.fit/p/npub1nope")).toBeNull();
    expect(parseProfileShareUrl("https://linky.fit/p/da%20ve")).toBeNull();
    expect(parseProfileShareUrl(`https://linky.fit/${NPUB}`)).toBeNull();
    expect(parseProfileShareUrl(NPUB)).toBeNull();
  });
});

describe("buildOwnProfileShareUrl", () => {
  it("falls back to the npub for an address the user doesn't own", () => {
    const npubUrl = `https://linky.fit/p/${NPUB}`;
    expect(buildOwnProfileShareUrl(NPUB, "dave@linky.fit", [])).toBe(npubUrl);
    expect(
      buildOwnProfileShareUrl(NPUB, "dave@other.com", ["dave@other.com"]),
    ).toBe(npubUrl);
    expect(buildOwnProfileShareUrl(NPUB, null, [])).toBe(npubUrl);
  });
});
