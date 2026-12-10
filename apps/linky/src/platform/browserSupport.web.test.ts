// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BUNDLES = [
  "/_expo/static/js/web/__expo-metro-runtime-a.js",
  "/_expo/static/js/web/__common-b.js",
  "/_expo/static/js/web/index-c.js",
];

const runCheck = async () => {
  vi.resetModules();
  await import("./browserSupport.web");
};

describe("browser check", () => {
  beforeEach(() => {
    vi.stubGlobal("LINKY_BUNDLES", BUNDLES);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: () => Promise.resolve() },
    });
    document.body.replaceChildren();
    document.documentElement.removeAttribute("data-linky-unsupported");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "locks");
  });

  describe("on a browser it refuses", () => {
    const SEED = "academic acid acrobat romp chubby ending";
    const NSEC = `nsec1${"q".repeat(58)}`;
    const refuseWith = async (stored: Record<string, string>) => {
      localStorage.clear();
      for (const [key, value] of Object.entries(stored))
        localStorage.setItem(key, value);
      Reflect.deleteProperty(Array, "fromAsync");
      try {
        await runCheck();
      } finally {
        Object.defineProperty(Array, "fromAsync", {
          configurable: true,
          writable: true,
          value: async () => [],
        });
      }
    };
    const storage = () => JSON.stringify(Object.entries(localStorage).sort());
    const revealButton = () =>
      document.querySelector<HTMLButtonElement>("#linky-show-account-secret");
    const shownSecret = () =>
      document.querySelector("#linky-account-secret")?.textContent ?? null;

    afterEach(() => localStorage.clear());

    it("shows the stored recovery seed only after a tap, and changes no storage", async () => {
      await refuseWith({
        "linky.nostr_slip39_seed": ` ${SEED} `,
        "linky.nostr_nsec": NSEC,
        "linky.lang": "en",
      });
      const before = storage();
      expect(revealButton()?.textContent).toBe("Show recovery seed");
      expect(document.body.textContent).not.toContain(SEED);

      revealButton()?.click();
      expect(shownSecret()).toBe(SEED);
      expect(document.body.textContent).toContain(
        "These words open your account in an up-to-date browser or on another device.",
      );
      expect(document.body.textContent).not.toContain(NSEC);
      expect(revealButton()).toBeNull();
      expect(storage()).toBe(before);
    });
  });
});
