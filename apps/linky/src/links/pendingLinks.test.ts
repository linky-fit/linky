import { describe, expect, it, vi } from "vitest";
import { createPendingLinkStore } from "./pendingLinks";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const profile = { _tag: "SharedProfile", npub: NPUB } as const;
const token = { _tag: "Text", text: "cashu:cashuBtoken" } as const;
const any = () => true;

describe("the inbound link store", () => {
  it("keeps a link that arrives before a session until one takes it, once", () => {
    const store = createPendingLinkStore();
    const release = vi.fn();
    store.offer({ link: token, source: "url", release });

    const taken = store.take(any);
    expect(taken?.link).toEqual(token);
    expect(release).toHaveBeenCalledOnce();
    expect(store.take(any)).toBeNull();
  });

  it("leaves a link to the handler that wants it", () => {
    const store = createPendingLinkStore();
    store.offer({ link: profile, source: "fragment" });
    expect(store.take((link) => link._tag !== "SharedProfile")).toBeNull();
    expect(store.take((link) => link._tag === "SharedProfile")?.link).toEqual(
      profile,
    );
  });

  it("lets a newer link replace a waiting one and tells the listeners", () => {
    const store = createPendingLinkStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.offer({ link: token, source: "url" });
    store.offer({ link: profile, source: "fragment" });
    unsubscribe();
    store.offer({ link: token, source: "url" });

    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.take(any)?.link).toEqual(token);
  });

  it("puts a waiting link back for the reload that finishes signing in", () => {
    const store = createPendingLinkStore();
    const carry = vi.fn();
    store.carryAcrossReload();
    store.offer({ link: profile, source: "fragment", carry });
    store.carryAcrossReload();
    expect(carry).toHaveBeenCalledOnce();
  });

  it("forgets a waiting link at sign-out and releases it", () => {
    const store = createPendingLinkStore();
    const release = vi.fn();
    store.offer({ link: token, source: "url", release });
    store.close();
    expect(release).toHaveBeenCalledOnce();
    expect(store.take(any)).toBeNull();
  });

  it("releases every link offered after a sign-out or identity switch, keeping none and telling no listener", () => {
    const store = createPendingLinkStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.close();
    const release = vi.fn();
    store.offer({ link: token, source: "url", release });

    expect(release).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();
    expect(store.take(any)).toBeNull();
  });
});
