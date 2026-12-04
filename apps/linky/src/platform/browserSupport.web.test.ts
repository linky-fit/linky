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
});
