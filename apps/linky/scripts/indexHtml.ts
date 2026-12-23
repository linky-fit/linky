import { createHash } from "node:crypto";
import { contentSecurityPolicy } from "../src/platform/contentSecurityPolicy.web";

const BUNDLE_TAG = /<script src="([^"]+)" defer><\/script>/g;
const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;

/** The bundles `expo export` put into index.html, in their order. */
export const exportedBundles = (html: string): ReadonlyArray<string> => {
  const bundles = Array.from(html.matchAll(BUNDLE_TAG), ([, src = ""]) => src);
  if (bundles.length === 0) throw new Error("index.html loads no bundle");
  return bundles;
};

const inline = (attribute: string, script: string) =>
  `<script ${attribute}="">${script.replaceAll("</script", "<\\/script")}</script>`;

const hashSource = (script: string) =>
  `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

// A font is fetched in CORS mode even from its own origin; without `crossorigin` the preload would not match and the browser would download it twice.
const preloadFont = (url: string) =>
  `<link rel="preload" href="${url}" as="font" type="font/ttf" crossorigin="" />`;

/**
 * The exported index.html as it ships: the fonts preloaded, the browser check and the boot shell
 * inlined at the end of the head, the browser check loading the bundles in
 * place of their script tags, and a Content-Security-Policy meta tag leading
 * the head that admits those two inline scripts by hash.
 */
export const finishIndexHtml = (
  html: string,
  scripts: { readonly browserCheck: string; readonly bootShell: string },
  fonts: ReadonlyArray<string>,
  allowLocalhost: boolean,
): string => {
  if (html.includes("data-linky-boot-shell"))
    throw new Error("index.html already has the shell");
  if (html.split("<head>").length !== 2 || html.split("</head>").length !== 2)
    throw new Error("Expected one <head> and one </head> in index.html");
  const page = html
    .replaceAll(BUNDLE_TAG, "")
    .replace(
      "</head>",
      `${fonts.map(preloadFont).join("")}${inline("data-linky-browser-check", scripts.browserCheck)}${inline("data-linky-boot-shell", scripts.bootShell)}</head>`,
    );
  const policy = contentSecurityPolicy({
    scriptHashes: Array.from(page.matchAll(INLINE_SCRIPT), ([, script = ""]) =>
      hashSource(script),
    ),
    allowLocalhost,
  });
  return page.replace(
    "<head>",
    `<head><meta http-equiv="Content-Security-Policy" content="${policy}" />`,
  );
};
