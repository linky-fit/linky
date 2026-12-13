import { createHash } from "node:crypto";
import { contentSecurityPolicy } from "../src/platform/contentSecurityPolicy.web";

const BUNDLE_TAG = /<script src="([^"]+)" defer><\/script>/g;
const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;

export const exportedBundles = (html: string): ReadonlyArray<string> => {
  const bundles = Array.from(html.matchAll(BUNDLE_TAG), ([, src = ""]) => src);
  if (bundles.length === 0) throw new Error("index.html loads no bundle");
  return bundles;
};

const inline = (attr: string, script: string) =>
  `<script ${attr}="">${script.replaceAll("</script", "<\\/script")}</script>`;

export const finishIndexHtml = (
  html: string,
  scripts: { readonly browserCheck: string; readonly bootShell: string },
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
      `${inline("data-linky-browser-check", scripts.browserCheck)}${inline("data-linky-boot-shell", scripts.bootShell)}</head>`,
    );
  const policy = contentSecurityPolicy({
    scriptHashes: Array.from(
      page.matchAll(INLINE_SCRIPT),
      ([, s = ""]) =>
        `'sha256-${createHash("sha256").update(s).digest("base64")}'`,
    ),
    allowLocalhost,
  });
  return page.replace(
    "<head>",
    `<head><meta http-equiv="Content-Security-Policy" content="${policy}" />`,
  );
};
