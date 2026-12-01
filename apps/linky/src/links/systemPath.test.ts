import type { ConfigContext } from "expo/config";
import { describe, expect, it } from "vitest";
import appConfig from "../../app.config";
import { LINK_SCHEMES, redirectSystemPath } from "./systemPath";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const LONG = "A".repeat(200_000);

const malformed = (scheme: string): readonly string[] => [
  `${scheme}:`,
  `${scheme}://`,
  `${scheme}:${LONG}`,
  `${scheme}://${LONG}`,
  `${scheme}:%ZZ%00%E0%A4%A`,
  `${scheme}://%%%25%F0%9F`,
  `${scheme.toUpperCase()}:junk`,
];

describe("a URL the system opens the app with", () => {
  it("is consumed for every scheme the app registers", () => {
    const context: ConfigContext = {
      projectRoot: `${__dirname}/../..`,
      staticConfigPath: null,
      packageJsonPath: null,
      config: {},
    };
    expect(appConfig(context).scheme).toEqual(LINK_SCHEMES);
  });

  it.each(LINK_SCHEMES.flatMap(malformed))(
    "never reaches the router when it reads as no link: %#",
    (path) => {
      expect(redirectSystemPath({ path, initial: true })).toBe("/");
      expect(redirectSystemPath({ path, initial: false })).toBeNull();
    },
  );

  it.each([
    "cashu:cashuBo2FteCJodHRwOi8vbG9jYWxob3N0OjMzMzhh",
    "nostr:npub1invalid",
    "nostr:nevent1qqs",
    "nostrconnect://not-a-pubkey?secret=s",
    "linky://chat/",
  ])("drops the truncated or invalid %s", (path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe("/");
    expect(redirectSystemPath({ path, initial: false })).toBeNull();
  });

  it("consumes a valid link the shell then takes from the system", () => {
    expect(redirectSystemPath({ path: `nostr:${NPUB}`, initial: true })).toBe(
      "/",
    );
    expect(
      redirectSystemPath({ path: `linky://add/${NPUB}`, initial: false }),
    ).toBeNull();
  });

  it("leaves a path of the app's own to the router", () => {
    expect(redirectSystemPath({ path: "/wallet", initial: true })).toBe(
      "/wallet",
    );
  });
});
