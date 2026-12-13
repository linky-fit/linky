// @vitest-environment jsdom
/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { finishIndexHtml } from "./indexHtml";

const EXPORTED = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Linky</title></head><body><div id="root"></div><script src="/_expo/static/js/web/__expo-metro-runtime-a.js" defer></script><script src="/_expo/static/js/web/__common-b.js" defer></script><script src="/_expo/static/js/web/index-c.js" defer></script></body></html>`;
const SCRIPTS = {
  browserCheck: "(function(){var a='</script>';})();",
  bootShell: "(function(){window.shell=1})();",
};
const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");
const sha = (s: string) =>
  `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

it.each([false, true])(
  "leads with CSP admitting exact inline scripts (allowLocalhost=%s)",
  (allowLocalhost) => {
    const doc = parse(finishIndexHtml(EXPORTED, SCRIPTS, allowLocalhost));
    const meta = doc.head.firstElementChild;
    expect(meta?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    const policy = meta?.getAttribute("content") ?? "";
    const scripts = Array.from(doc.querySelectorAll("script"));
    expect(
      scripts.map((s) => [s.getAttribute("src"), s.parentElement?.tagName]),
    ).toEqual([
      [null, "HEAD"],
      [null, "HEAD"],
    ]);
    expect(scripts[0]?.hasAttribute("data-linky-browser-check")).toBe(true);
    expect(scripts[1]?.hasAttribute("data-linky-boot-shell")).toBe(true);
    const scriptSrc = policy
      .split("; ")
      .find((d) => d.startsWith("script-src "));
    expect(scriptSrc?.split(" ")).toEqual([
      "script-src",
      "'self'",
      "'wasm-unsafe-eval'",
      ...scripts.map((s) => sha(s.textContent)),
    ]);
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy.includes("ws://localhost:*")).toBe(allowLocalhost);
    expect(doc.querySelector("[data-linky-browser-check]")?.textContent).toBe(
      "(function(){var a='<\\/script>';})();",
    );
  },
);

it("shipped page admits color-mode and boot inline scripts by hash only", () => {
  const exported = readFileSync(
    join(import.meta.dirname, "../public/index.html"),
    "utf8",
  )
    .replace("%LANG_ISO_CODE%", "en")
    .replace("%WEB_TITLE%", "Linky")
    .replace(
      "</body>",
      '<script src="/_expo/static/js/web/index-c.js" defer></script></body>',
    );
  const page = parse(finishIndexHtml(exported, SCRIPTS, false));
  const scriptSrc =
    page.head.firstElementChild
      ?.getAttribute("content")
      ?.split("; ")
      .find((d) => d.startsWith("script-src ")) ?? "";
  const scripts = Array.from(page.querySelectorAll("script"));
  expect(scripts).toHaveLength(3);
  for (const s of scripts) expect(scriptSrc).toContain(sha(s.textContent));
  expect(scriptSrc).not.toContain("'unsafe-inline'");
});
