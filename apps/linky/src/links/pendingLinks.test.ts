import { describe, expect, it, vi } from "vitest";
import { createPendingLinkStore } from "./pendingLinks";

const token = { _tag: "Text", text: "cashu:cashuBtoken" } as const;
const any = () => true;

describe("the inbound link store", () => {
  it("keeps a link that arrives before a session until one takes it, once", () => {
    const store = createPendingLinkStore();
    const release = vi.fn();
    store.offer({ link: token, source: "url", release });

    expect(store.waiting()).toBe(true);

    const taken = store.take(any);
    expect(taken?.link).toEqual(token);
    expect(release).toHaveBeenCalledOnce();
    expect(store.waiting()).toBe(false);
    expect(store.take(any)).toBeNull();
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
