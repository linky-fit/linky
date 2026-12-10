// @vitest-environment jsdom
import { parseNostrConnectUri } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { describe, expect, it } from "vitest";
import {
  describeSiteLogin,
  type SiteLoginRequest,
} from "@linky-fit/linky-core/lib/siteLogin";

const CLIENT = makeIdentity().pubkey;
const uri = (query: string) =>
  `nostrconnect://${CLIENT}?relay=wss%3A%2F%2Frelay.example.com&secret=s3cr3t${query}`;

const relayLogin = (query: string): SiteLoginRequest => {
  const request = parseNostrConnectUri(uri(query));
  if (!request) throw new Error("fixture URI did not parse");
  return { channel: "relay", request };
};

describe("describeSiteLogin", () => {
  it.each([
    ["a url that is not a site", "&perms=sign_event%3A24139&url=not%20a%20url"],
    ["no permissions", "&url=https%3A%2F%2Fexample.com"],
    [
      "only a blanket sign_event",
      "&perms=sign_event&url=https%3A%2F%2Fexample.com",
    ],
    [
      "a different kind",
      "&perms=sign_event%3A22242&url=https%3A%2F%2Fexample.com",
    ],
  ])("has no audience for a relay request with %s", (_name, query) => {
    expect(describeSiteLogin(relayLogin(query)).audience).toBeNull();
  });

  it("announces a device link only for the explicit permission", () => {
    const perms = "sign_event%3A24139%2Csign_event%3A24138";
    expect(
      describeSiteLogin(
        relayLogin(`&perms=${perms}&url=https%3A%2F%2Fexample.com&name=App`),
      ).linksDevice,
    ).toBe(true);
  });
});
