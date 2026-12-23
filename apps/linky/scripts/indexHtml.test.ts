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

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");

it("keeps an inline script from closing its element early", () => {
  const document = parse(finishIndexHtml(EXPORTED, SCRIPTS, false));
  expect(
    document.querySelector("[data-linky-browser-check]")?.textContent,
  ).toBe("(function(){var a='<\\/script>';})();");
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
});
