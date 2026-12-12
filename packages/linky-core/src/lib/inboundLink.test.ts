import { describe, expect, it } from "vitest";
import { readInboundUrl } from "./inboundLink";

const npub = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";

describe("NFC profiles", () => {
  it.each([`https://linky.fit/p/${npub}?nfc=1`, `linky://add/${npub}`])(
    "opens the shared profile from %s",
    (url) => {
      expect(readInboundUrl(url)).toEqual({ _tag: "SharedProfile", npub });
    },
  );

  it.each([`nostr://${npub}`, `https://linky.fit/p/${npub}`])(
    "still handles %s as a scan",
    (url) => {
      expect(readInboundUrl(url)).toEqual({
        _tag: "Text",
        text: `nostr:${npub}`,
      });
    },
  );

  it("rejects a bad npub", () => {
    expect(readInboundUrl("https://linky.fit/p/npub1bad?nfc=1")).toBeNull();
  });
});
