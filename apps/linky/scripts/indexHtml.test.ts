// @vitest-environment jsdom
/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { exportedBundles, finishIndexHtml } from "./indexHtml";

const EXPORTED = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Linky</title>
  </head>
  <body>
    <div id="root"></div>
  <script src="/_expo/static/js/web/__expo-metro-runtime-a.js" defer></script><script src="/_expo/static/js/web/__common-b.js" defer></script><script src="/_expo/static/js/web/index-c.js" defer></script>
</body>
</html>`;

const SCRIPTS = {
  browserCheck: "(function(){var a='</script>';})();",
  bootShell: "(function(){window.shell=1})();",
};

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");

it("lists the exported bundles in their order", () => {
  expect(exportedBundles(EXPORTED)).toEqual([
    "/_expo/static/js/web/__expo-metro-runtime-a.js",
    "/_expo/static/js/web/__common-b.js",
    "/_expo/static/js/web/index-c.js",
  ]);
  expect(() => exportedBundles("<html></html>")).toThrow();
});

it.each([false, true])(
  "leads with a policy that admits exactly its inline scripts, local services %s",
  (allowLocalhost) => {
    const document = parse(finishIndexHtml(EXPORTED, SCRIPTS, allowLocalhost));
    const meta = document.head.firstElementChild;
    expect(meta?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    const policy = meta?.getAttribute("content") ?? "";

    const scripts = Array.from(document.querySelectorAll("script"));
    expect(scripts.map((script) => script.getAttribute("src"))).toEqual([
      null,
      null,
    ]);
    expect(scripts.map((script) => script.parentElement?.tagName)).toEqual([
      "HEAD",
      "HEAD",
    ]);
    expect(scripts[0]?.hasAttribute("data-linky-browser-check")).toBe(true);
    expect(scripts[1]?.hasAttribute("data-linky-boot-shell")).toBe(true);
    const scriptSources = policy
      .split("; ")
      .find((directive) => directive.startsWith("script-src "));
    expect(scriptSources?.split(" ")).toEqual([
      "script-src",
      "'self'",
      "'wasm-unsafe-eval'",
      ...scripts.map(
        (script) =>
          `'sha256-${createHash("sha256").update(script.textContent).digest("base64")}'`,
      ),
    ]);
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy.includes("ws://localhost:*")).toBe(allowLocalhost);
  },
);

it("keeps an inline script from closing its element early", () => {
  const document = parse(finishIndexHtml(EXPORTED, SCRIPTS, false));
  expect(
    document.querySelector("[data-linky-browser-check]")?.textContent,
  ).toBe("(function(){var a='<\\/script>';})();");
});

it("refuses a page it already finished", () => {
  const finished = finishIndexHtml(EXPORTED, SCRIPTS, false);
  expect(() => finishIndexHtml(finished, SCRIPTS, false)).toThrow();
});

/** public/index.html as `expo export` writes it, with its placeholders filled and the bundles appended. */
const exportedPage = () =>
  readFileSync(join(import.meta.dirname, "../public/index.html"), "utf8")
    .replace("%LANG_ISO_CODE%", "en")
    .replace("%WEB_TITLE%", "Linky")
    .replace(
      "</body>",
      '<script src="/_expo/static/js/web/index-c.js" defer></script></body>',
    );

describe("the shipped page", () => {
  const document = () => parse(finishIndexHtml(exportedPage(), SCRIPTS, false));

  it("admits its color mode script by hash, with no unsafe inline scripts", () => {
    const page = document();
    const policy =
      page.head.firstElementChild?.getAttribute("content")?.split("; ") ?? [];
    const scriptSources =
      policy.find((directive) => directive.startsWith("script-src ")) ?? "";
    const scripts = Array.from(page.querySelectorAll("script"));
    expect(scripts).toHaveLength(3);
    for (const script of scripts)
      expect(scriptSources).toContain(
        `'sha256-${createHash("sha256").update(script.textContent).digest("base64")}'`,
      );
    expect(scriptSources).not.toContain("'unsafe-inline'");
  });

  it("keeps the Vite page's viewport, theme color and translation opt-out", () => {
    const page = document();
    const meta = (name: string) =>
      page.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
    expect(meta("viewport")?.split(/,\s*/u)).toEqual([
      "width=device-width",
      "initial-scale=1.0",
      "maximum-scale=1.0",
      "user-scalable=no",
      "viewport-fit=cover",
      "interactive-widget=resizes-content",
    ]);
    expect(meta("theme-color")).toBe("#070b14");
    expect(meta("google")).toBe("notranslate");
    expect(page.documentElement.getAttribute("translate")).toBe("no");
  });

  describe("its color mode script", () => {
    const colorScript = () =>
      Array.from(document().querySelectorAll("script")).find((script) =>
        script.textContent.includes("linky.color_mode"),
      )?.textContent ?? "";

    /** Runs the script on this test's document, with the stored preference and the system's scheme. */
    const paint = (stored: string | null | Error, systemLight: boolean) => {
      globalThis.document.documentElement.removeAttribute("data-color-mode");
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => {
          if (stored instanceof Error) throw stored;
          return key === "linky.color_mode" ? stored : null;
        },
      });
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: systemLight && query === "(prefers-color-scheme: light)",
      }));
      new Function(colorScript())();
      vi.unstubAllGlobals();
      return globalThis.document.documentElement.getAttribute(
        "data-color-mode",
      );
    };

    it.each([
      ["a stored light mode", "light", false, "light"],
      ["a stored dark mode", "dark", true, null],
      ["no preference on a light system", null, true, "light"],
      ["no preference on a dark system", null, false, null],
      ["storage that throws", new Error("SecurityError"), true, null],
    ])("paints %s", (_, stored, systemLight, painted) => {
      expect(paint(stored, systemLight)).toBe(painted);
    });
  });
});
