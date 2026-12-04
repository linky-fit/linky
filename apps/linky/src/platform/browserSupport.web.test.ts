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

const bundleError = (bundle: string, error: Error) =>
  new ErrorEvent("error", {
    error,
    filename: new URL(bundle, location.href).href,
    message: `Uncaught ${error.name}: ${error.message}`,
  });

// Stands in for the page's other error listeners, so vitest does not report the dispatched errors as its own.
const otherErrorListener = () => {};

describe("browser check", () => {
  beforeEach(() => {
    window.addEventListener("error", otherErrorListener);
    vi.stubGlobal("LINKY_BUNDLES", BUNDLES);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: () => Promise.resolve() },
    });
    document.body.replaceChildren();
    document.documentElement.removeAttribute("data-linky-unsupported");
  });

  afterEach(() => {
    window.removeEventListener("error", otherErrorListener);
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "locks");
    // Each run leaves its listeners behind; mounting removes them.
    window.dispatchEvent(new Event("linky-app-mounted"));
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

  it("asks for a browser update when a bundle does not parse, and tells the boot shell", async () => {
    await runCheck();
    const unsupported = vi.fn();
    window.addEventListener("linky-browser-unsupported", unsupported);

    window.dispatchEvent(
      bundleError(BUNDLES[1] ?? "", new SyntaxError("Unexpected token '#'")),
    );

    expect(message()).toBe("Update your browser");
    expect(
      document.documentElement.getAttribute("data-linky-unsupported"),
    ).toBe("bundle-syntax");
    expect(unsupported).toHaveBeenCalledOnce();
    window.removeEventListener("linky-browser-unsupported", unsupported);
  });

  it("asks for a browser update when a route chunk a bundle loads does not parse", async () => {
    await runCheck();
    window.dispatchEvent(
      bundleError(
        "/_expo/static/js/web/_layout-d.js",
        new SyntaxError("Unexpected token '#'"),
      ),
    );
    expect(message()).toBe("Update your browser");
  });

  it.each([
    [
      "a runtime error in a bundle",
      BUNDLES[2],
      new TypeError("x is undefined"),
    ],
    [
      "JSON a bundle could not parse",
      BUNDLES[2],
      new SyntaxError("Unexpected token 'x', \"x\" is not valid JSON"),
    ],
    [
      "a syntax error outside the bundles",
      "/sw.js",
      new SyntaxError("Unexpected token '#'"),
    ],
  ])("leaves %s to the boot shell", async (_, bundle, error) => {
    await runCheck();
    window.dispatchEvent(bundleError(bundle ?? "", error));
    expect(message()).toBeNull();
  });

  it("stops watching the bundles once the app has mounted", async () => {
    await runCheck();
    window.dispatchEvent(new Event("linky-app-mounted"));
    window.dispatchEvent(
      bundleError(BUNDLES[2] ?? "", new SyntaxError("Unexpected token '#'")),
    );
    expect(message()).toBeNull();
  });
});
