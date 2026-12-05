import { describe, expect, it, vi } from "vitest";
import { createPendingLinkStore, LINK_TURN_DEADLINE_MS } from "./pendingLinks";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const profile = { _tag: "SharedProfile", npub: NPUB } as const;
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

  describe("taking turns", () => {
    /** A handling that settles only when the test says so. */
    const deferred = () => {
      let settle = () => {};
      let fail: (error: Error) => void = () => {};
      const handled = new Promise<void>((resolve, reject) => {
        settle = resolve;
        fail = reject;
      });
      return { handled, settle, fail };
    };

    it("starts a link's handling only once the one before it settled, in the order taken", async () => {
      const store = createPendingLinkStore();
      const first = deferred();
      const started: string[] = [];
      store.handleInTurn(() => {
        started.push("first");
        return first.handled;
      });
      store.handleInTurn(async () => void started.push("second"));

      await vi.waitFor(() => expect(started).toEqual(["first"]));
      await Promise.resolve();
      expect(started).toEqual(["first"]);
      first.settle();
      await vi.waitFor(() => expect(started).toEqual(["first", "second"]));
    });

    it.each([
      [
        "rejects",
        (handling: ReturnType<typeof deferred>) =>
          handling.fail(new Error("mint down")),
      ],
      ["throws before it settles", () => {}],
    ] as const)("hands the turn on when a handling %s", async (how, end) => {
      const store = createPendingLinkStore();
      const first = deferred();
      const next = vi.fn(async () => {});
      store.handleInTurn(() => {
        if (how === "throws before it settles") throw new Error("broken");
        return first.handled;
      });
      store.handleInTurn(next);
      end(first);

      await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
    });

    it("hands the turn on when a handling has not settled by its deadline", async () => {
      vi.useFakeTimers();
      try {
        const store = createPendingLinkStore();
        const next = vi.fn(async () => {});
        store.handleInTurn(() => new Promise<void>(() => {}));
        store.handleInTurn(next);

        await vi.advanceTimersByTimeAsync(LINK_TURN_DEADLINE_MS - 1);
        expect(next).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(next).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it("starts a handling with the key of one still unsettled only once that one settled, past the deadline too", async () => {
      vi.useFakeTimers();
      try {
        const store = createPendingLinkStore();
        const first = deferred();
        const sameNpub = vi.fn(async () => {});
        const otherNpub = vi.fn(async () => {});
        store.handleInTurn(() => first.handled, NPUB);
        store.handleInTurn(sameNpub, NPUB);
        store.handleInTurn(otherNpub, "npub1other");

        await vi.advanceTimersByTimeAsync(LINK_TURN_DEADLINE_MS);
        expect(sameNpub).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(LINK_TURN_DEADLINE_MS);
        expect(otherNpub).toHaveBeenCalledOnce();
        expect(sameNpub).not.toHaveBeenCalled();

        first.settle();
        await vi.advanceTimersByTimeAsync(0);
        expect(sameNpub).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it("starts no waiting handling of a key once intake closed", async () => {
      const store = createPendingLinkStore();
      const first = deferred();
      const sameNpub = vi.fn(async () => {});
      store.handleInTurn(() => first.handled, NPUB);
      store.handleInTurn(sameNpub, NPUB);
      await Promise.resolve();
      store.close();
      first.settle();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(sameNpub).not.toHaveBeenCalled();
    });

    it("handles no link whose turn comes after intake closed", async () => {
      const store = createPendingLinkStore();
      const first = deferred();
      const next = vi.fn(async () => {});
      store.handleInTurn(() => first.handled);
      store.handleInTurn(next);
      store.close();
      first.settle();
      await first.handled;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(next).not.toHaveBeenCalled();
    });
  });
});
