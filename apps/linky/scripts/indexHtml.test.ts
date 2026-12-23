// @vitest-environment jsdom
/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { finishIndexHtml } from "./indexHtml";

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

const FONTS = ["/assets/@fonts+a@1/A.1.ttf", "/assets/@fonts+a@1/B.2.ttf"];

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");

it.each([false, true])(
  "leads with a policy that admits exactly its inline scripts, local services %s",
  (allowLocalhost) => {
    const document = parse(
      finishIndexHtml(EXPORTED, SCRIPTS, FONTS, allowLocalhost),
    );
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
  const document = parse(finishIndexHtml(EXPORTED, SCRIPTS, FONTS, false));
  expect(
    document.querySelector("[data-linky-browser-check]")?.textContent,
  ).toBe("(function(){var a='<\\/script>';})();");
});

it("preloads each font the way FontFace requests it, before the scripts", () => {
  const document = parse(finishIndexHtml(EXPORTED, SCRIPTS, FONTS, false));
  const preloads = Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[rel="preload"]'),
  );
  expect(
    preloads.map((link) => [
      link.getAttribute("href"),
      link.getAttribute("as"),
      link.getAttribute("crossorigin"),
    ]),
  ).toEqual(FONTS.map((font) => [font, "font", ""]));
  expect(preloads.at(-1)?.nextElementSibling?.tagName).toBe("SCRIPT");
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
  const document = () =>
    parse(finishIndexHtml(exportedPage(), SCRIPTS, FONTS, false));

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
});
