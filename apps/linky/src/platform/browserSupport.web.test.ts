// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BUNDLES = [
  "/_expo/static/js/web/__expo-metro-runtime-a.js",
  "/_expo/static/js/web/__common-b.js",
  "/_expo/static/js/web/index-c.js",
];

const REQUIRED = [
  ["Set.prototype", "difference"],
  ["Promise", "withResolvers"],
  ["Array", "fromAsync"],
  ["String.prototype", "isWellFormed"],
  ["URL", "canParse"],
  ["Array.prototype", "toSorted"],
  ["Array.prototype", "toReversed"],
  ["Array.prototype", "toSpliced"],
  ["navigator.locks", "request"],
] as const;

const ownerOf = (path: string): object =>
  path
    .split(".")
    .reduce<object>((owner, name) => Object(Reflect.get(owner, name)), window);

const runCheck = async () => {
  vi.resetModules();
  await import("./browserSupport.web");
};

const loadedBundles = () =>
  Array.from(document.querySelectorAll("script"), (script) => ({
    src: script.getAttribute("src"),
    async: script.async,
  }));

const message = () =>
  document.querySelector("#linky-update-browser h1")?.textContent ?? null;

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

  it("loads the bundles in their order on a supported browser", async () => {
    await runCheck();

    expect(loadedBundles()).toEqual(
      BUNDLES.map((src) => ({ src, async: false })),
    );
    expect(message()).toBeNull();
    expect(
      document.documentElement.hasAttribute("data-linky-unsupported"),
    ).toBe(false);
  });

  it("leaves a browser without device storage to the boot's storage question", async () => {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {},
    });
    try {
      await runCheck();
    } finally {
      Reflect.deleteProperty(navigator, "storage");
    }

    expect(message()).toBeNull();
    expect(loadedBundles()).toHaveLength(BUNDLES.length);
  });

  it.each(REQUIRED)(
    "asks for a browser update and loads nothing without %s.%s",
    async (owner, name) => {
      const target = ownerOf(owner);
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      Object.defineProperty(target, name, {
        configurable: true,
        value: undefined,
      });
      try {
        await runCheck();
      } finally {
        if (descriptor) Object.defineProperty(target, name, descriptor);
        else Reflect.deleteProperty(target, name);
      }

      expect(message()).toBe("Update your browser");
      expect(
        document.documentElement.getAttribute("data-linky-unsupported"),
      ).toBe(`${owner}.${name}`);
      expect(loadedBundles()).toEqual([]);
    },
  );

  it("speaks Czech to a Czech browser", async () => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("cs-CZ");
    Reflect.deleteProperty(Array, "fromAsync");
    try {
      await runCheck();
    } finally {
      vi.restoreAllMocks();
      Object.defineProperty(Array, "fromAsync", {
        configurable: true,
        writable: true,
        value: async () => [],
      });
    }
    expect(message()).toBe("Aktualizujte prohlížeč");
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

    it("shows the nsec of an account that has no recovery seed", async () => {
      await refuseWith({ "linky.nostr_nsec": NSEC });
      expect(revealButton()?.textContent).toBe("Show nsec");
      expect(document.body.textContent).not.toContain(NSEC);
      revealButton()?.click();
      expect(shownSecret()).toBe(NSEC);
      expect(document.body.textContent).toContain(
        "This key opens your account in an up-to-date browser or on another device.",
      );
    });

    it.each([{}, { "linky.nostr_slip39_seed": "  " }])(
      "offers nothing without an identity: %o",
      async (stored) => {
        await refuseWith(stored);
        expect(message()).toBe("Update your browser");
        expect(revealButton()).toBeNull();
      },
    );

    it("offers nothing when the storage cannot be read", async () => {
      const getItem = vi
        .spyOn(Storage.prototype, "getItem")
        .mockImplementation(() => {
          throw new Error("SecurityError");
        });
      try {
        await refuseWith({});
      } finally {
        getItem.mockRestore();
      }
      expect(message()).toBe("Update your browser");
      expect(revealButton()).toBeNull();
    });

    it("speaks Czech to a Czech browser", async () => {
      vi.spyOn(navigator, "language", "get").mockReturnValue("cs-CZ");
      try {
        await refuseWith({ "linky.nostr_slip39_seed": SEED });
        expect(revealButton()?.textContent).toBe("Zobrazit obnovovací seed");
        revealButton()?.click();
      } finally {
        vi.restoreAllMocks();
      }
      expect(document.body.textContent).toContain(
        "Tato slova otevřou váš účet v aktuálním prohlížeči nebo na jiném zařízení.",
      );
    });
  });
});
