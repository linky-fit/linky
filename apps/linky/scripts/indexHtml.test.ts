// @vitest-environment jsdom
/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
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
