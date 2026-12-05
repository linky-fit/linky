// @vitest-environment jsdom
import { isLinkauthLink } from "@linky-fit/linkauth/signer";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { afterEach, describe, expect, it } from "vitest";
import { CALLBACK_URL, linkauthFragment } from "../../test/siteLoginFixtures";
import { listenForFragmentLinksInTest } from "../../test/fragmentListener";
import { acceptStartFragment } from "./fragmentLinks.web";
import { inboundLinks } from "./pendingLinks";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const SALT = "test-salt";
const any = () => true;

const NOSTRCONNECT = `nostrconnect://${makeIdentity().pubkey}?relay=wss%3A%2F%2Frelay.example.com&secret=s3cr3t`;
const LINKAUTH = linkauthFragment({ cb: CALLBACK_URL });

const load = (url: string) => window.history.replaceState(null, "", url);

afterEach(() => {
  inboundLinks.reset();
  load("/");
});

describe("a web link's fragment", () => {
  it("hands a payload to the inbound links and leaves the address bar clean", () => {
    load(`/#add/${NPUB}`);
    acceptStartFragment(SALT);
    expect(window.location.href).toBe(`${window.location.origin}/`);
    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "SharedProfile",
      npub: NPUB,
    });
  });

  it("puts the payload back for the reload that finishes signing in", () => {
    load(`/#add/${NPUB}`);
    acceptStartFragment(SALT);
    inboundLinks.carryAcrossReload();
    expect(window.location.hash).toBe(`#add/${NPUB}`);
  });

  it("turns an old route hash into its path, with or without a query", () => {
    load("/#wallet/history?ref=x");
    acceptStartFragment(SALT);
    expect(window.location.pathname).toBe("/wallet/history");
    expect(window.location.hash).toBe("");
    expect(inboundLinks.take(any)).toBeNull();
  });

  it.each(["/wallet", "/wallet/history", "/chat/x1y2", "/no/such/path"])(
    "takes every fragment out of the address bar on %s and hands it to the inbound links",
    (start) => {
      const fragments = [
        "#chat/raw-contact-id",
        "#wallet/history?ref=raw",
        `#add/${NPUB}`,
        "#cashuBo2FteCJodHRwOi8vbG9jYWxob3N0OjMzMzhhdWNzYXRhdIGiYWlIAJ",
        "#linkauth?secret=raw",
        "#nostrconnect://abcd?relay=wss%3A%2F%2Fr&secret=raw",
        "#wallet/onchain/send?address=bc1qraw&amount=21",
        "#payinvoice/lnbcrt50n1raw",
        "#payln/raw%40example.com",
        "#wallet/bank-payment/SPD*1.0*ACC:CZ6508000000192000145399*AM:1",
        "#nowhere/raw",
      ];
      for (const fragment of fragments) {
        load(`${start}?q=1${fragment}`);
        acceptStartFragment(SALT);
        expect(window.location.href).toBe(
          `${window.location.origin}${start}?q=1`,
        );
        expect(inboundLinks.take(any)?.link).not.toBeUndefined();
      }
    },
  );

  it.each([
    ["nostrconnect", NOSTRCONNECT],
    ["linkauth", LINKAUTH],
  ])(
    "hands a %s site login on whole and takes it out of the address bar without a history entry",
    (_name, login) => {
      load(`/wallet?ref=x#${login}`);
      const length = window.history.length;
      acceptStartFragment(SALT);
      expect(window.location.href).toBe(
        `${window.location.origin}/wallet?ref=x`,
      );
      expect(window.history.length).toBe(length);
      expect(inboundLinks.take(any)?.link).toEqual({
        _tag: "Text",
        text: login,
      });
    },
  );

  it("hands a linkauth link on as the signer reads it", () => {
    load(`/#${LINKAUTH}`);
    acceptStartFragment(SALT);
    const link = inboundLinks.take(any)?.link;
    expect(link?._tag === "Text" && isLinkauthLink(link.text)).toBe(true);
  });

  it("hands an old route hash the redirect cannot map to the inbound links", () => {
    load("/#nowhere/raw");
    acceptStartFragment(SALT);
    expect(window.location.href).toBe(`${window.location.origin}/`);
    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "Route",
      route: "nowhere/raw",
    });
  });

  it("takes a link opened in the running page as a hash change", () => {
    listenForFragmentLinksInTest();
    load("/wallet");
    window.location.hash = "#wallet/history";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(window.location.hash).toBe("");
    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "Route",
      route: "wallet/history",
    });
  });
});
