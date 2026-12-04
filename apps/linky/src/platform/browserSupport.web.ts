/*
 * The Expo web export's browser check, which scripts/buildBootShell.ts
 * inlines into index.html ahead of the boot shell and in place of the
 * bundles' script tags. It is written in ES5 syntax, which the build checks,
 * so that every browser runs it. A browser without a built-in the bundles
 * use gets the update message and nothing else: the boot shell stands down
 * and no bundle loads, so the profile's data stays as it was for the browser
 * after its update. A supported browser loads the bundles, and one of them or
 * of the chunks they load that fails to parse before the app mounts ends on
 * the same message.
 */

/** The bundles' URLs in the order the export loaded them, defined by the build. */
declare const LINKY_BUNDLES: ReadonlyArray<string>;

/**
 * Built-ins the bundles call without a fallback, newest first;
 * Promise.withResolvers sets the floor in Safari (17.4),
 * Set.prototype.difference in Chrome (122) and Firefox (127). Device storage
 * (OPFS) is not one: a current browser can switch it off, and the boot asks
 * then whether to go on in a temporary session.
 */
var REQUIRED_FEATURES = [
  "Set.prototype.difference",
  "Promise.withResolvers",
  "Array.fromAsync",
  "String.prototype.isWellFormed",
  "URL.canParse",
  "Array.prototype.toSorted",
  "Array.prototype.toReversed",
  "Array.prototype.toSpliced",
  "navigator.locks.request",
];

var UNSUPPORTED_ATTRIBUTE = "data-linky-unsupported";

function hasProperties(value: unknown): value is Record<string, unknown> {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function lookup(path: string): unknown {
  return path.split(".").reduce(function (value: unknown, name) {
    return hasProperties(value) ? value[name] : undefined;
  }, window);
}

function missingFeature(): string | undefined {
  return REQUIRED_FEATURES.filter(function (feature) {
    return typeof lookup(feature) !== "function";
  })[0];
}

function whenParsed(run: () => void): void {
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", run);
  else run();
}

function showUpdateMessage(): void {
  if (document.getElementById("linky-update-browser")) return;
  var isCzech = (navigator.language || "").toLowerCase().indexOf("cs") === 0;
  var panel = document.createElement("div");
  panel.id = "linky-update-browser";
  panel.style.cssText =
    "position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;overflow:auto;display:flex;align-items:center;justify-content:center;padding:24px;background:#070b14;color:#f9fbfc;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;text-align:center";

  var content = document.createElement("div");
  content.style.cssText = "max-width:420px";

  var title = document.createElement("h1");
  title.style.cssText = "font-size:20px;margin:0 0 14px";
  title.textContent = isCzech
    ? "Aktualizujte prohlížeč"
    : "Update your browser";

  var description = document.createElement("p");
  description.style.cssText =
    "font-size:14px;line-height:1.5;opacity:.85;margin:0";
  description.textContent = isCzech
    ? "Tento prohlížeč je na Linky příliš starý. Aktualizujte ho na nejnovější verzi a otevřete Linky znovu. Vaše data zůstanou v tomto zařízení uložená."
    : "This browser is too old for Linky. Update it to the latest version and open Linky again. Your data stays saved on this device.";

  content.appendChild(title);
  content.appendChild(description);
  panel.appendChild(content);
  document.body.appendChild(panel);
}

function refuse(reason: string): void {
  document.documentElement.setAttribute(UNSUPPORTED_ATTRIBUTE, reason);
  whenParsed(showUpdateMessage);
}

function isBundleParseError(event: ErrorEvent): boolean {
  var error: unknown = event.error;
  var name = hasProperties(error) ? error.name : undefined;
  var message = String(event.message);
  // JSON.parse throws SyntaxError at run time; every engine names JSON in that message.
  var syntaxError =
    (name === "SyntaxError" || /SyntaxError/.test(message)) &&
    !/JSON/.test(message);
  // Metro loads the route chunks it splits off from beside the bundles.
  var bundleDirectory = new URL(
    ".",
    new URL(LINKY_BUNDLES[0] || "/", location.href),
  ).href;
  return syntaxError && event.filename.indexOf(bundleDirectory) === 0;
}

function onBundleError(event: ErrorEvent): void {
  if (!isBundleParseError(event)) return;
  stopWatchingBundles();
  refuse("bundle-syntax");
  window.dispatchEvent(new Event("linky-browser-unsupported"));
}

function stopWatchingBundles(): void {
  window.removeEventListener("error", onBundleError);
  window.removeEventListener("linky-app-mounted", stopWatchingBundles);
}

function loadBundles(): void {
  LINKY_BUNDLES.forEach(function (bundle) {
    var script = document.createElement("script");
    script.src = bundle;
    // Inserted scripts run as they arrive unless told otherwise; the bundles must run in order.
    script.async = false;
    document.body.appendChild(script);
  });
}

var missing = missingFeature();
if (missing === undefined) {
  window.addEventListener("error", onBundleError);
  window.addEventListener("linky-app-mounted", stopWatchingBundles);
  whenParsed(loadBundles);
} else refuse(missing);
