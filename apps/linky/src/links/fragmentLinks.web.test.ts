// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  acceptStartFragment,
  listenForFragmentLinks,
} from "./fragmentLinks.web";
import { inboundLinks } from "./pendingLinks";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const SALT = "test-salt";
const any = () => true;

const load = (url: string) => window.history.replaceState(null, "", url);

afterEach(() => {
  inboundLinks.drop();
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

  it("takes a link opened in the running page as a hash change", () => {
    listenForFragmentLinks();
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
