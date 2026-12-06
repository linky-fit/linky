/*
 * The Expo web export's browser check, which scripts/buildBootShell.ts
 * inlines into index.html ahead of the boot shell and in place of the
 * bundles' script tags. It is written in ES5 syntax, which the build checks,
 * so that every browser runs it. A browser without a built-in the bundles
 * use gets the update message and nothing else: the boot shell stands down
 * and no bundle loads, so the profile's data stays as it was for the browser
 * after its update. A browser that can no longer update keeps a way to its
 * account: on a tap, the message shows the stored recovery seed, or the nsec
 * of an account without one, and writes nothing. A supported browser loads the bundles, which the build
 * keeps to syntax every such browser parses; one that still fails to load is
 * the boot shell's to recover.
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

/** Where every Linky web release keeps the identity secrets: frozen localStorage names holding the plain value. */
var RECOVERY_SEED_STORAGE_KEY = "linky.nostr_slip39_seed";
var NSEC_STORAGE_KEY = "linky.nostr_nsec";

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

function storedSecret(key: string): string | null {
  try {
    var value = (localStorage.getItem(key) || "").trim();
    return value === "" ? null : value;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- ES5 has no catch clause without a binding
  } catch (error) {
    return null;
  }
}

/** The secret that opens the account elsewhere: the recovery seed, or the nsec of an account that has none. */
function accountSecret(): { kind: "seed" | "nsec"; value: string } | null {
  var seed = storedSecret(RECOVERY_SEED_STORAGE_KEY);
  if (seed !== null) return { kind: "seed", value: seed };
  var nsec = storedSecret(NSEC_STORAGE_KEY);
  return nsec === null ? null : { kind: "nsec", value: nsec };
}

function revealAccountSecret(content: HTMLElement, isCzech: boolean): void {
  var secret = accountSecret();
  if (secret === null) return;
  var isSeed = secret.kind === "seed";
  var label = document.createElement("p");
  label.style.cssText = "font-size:14px;line-height:1.5;margin:24px 0 8px";
  label.textContent = isSeed
    ? isCzech
      ? "Tato slova otevřou váš účet v aktuálním prohlížeči nebo na jiném zařízení. Nikomu je neukazujte."
      : "These words open your account in an up-to-date browser or on another device. Show them to no one."
    : isCzech
      ? "Tento klíč otevře váš účet v aktuálním prohlížeči nebo na jiném zařízení. Nikomu ho neukazujte."
      : "This key opens your account in an up-to-date browser or on another device. Show it to no one.";
  var value = document.createElement("p");
  value.id = "linky-account-secret";
  value.style.cssText =
    "font-family:ui-monospace,Menlo,Consolas,monospace;font-size:15px;line-height:1.6;margin:0;padding:12px;border-radius:8px;background:#141a28;word-break:break-word;-webkit-user-select:all;user-select:all";
  value.textContent = secret.value;
  content.appendChild(label);
  content.appendChild(value);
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
  var secret = accountSecret();
  if (secret !== null) {
    var reveal = document.createElement("button");
    reveal.id = "linky-show-account-secret";
    reveal.type = "button";
    reveal.style.cssText =
      "margin-top:24px;padding:10px 18px;border:1px solid #f9fbfc;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:14px;cursor:pointer";
    reveal.textContent =
      secret.kind === "seed"
        ? isCzech
          ? "Zobrazit obnovovací seed"
          : "Show recovery seed"
        : isCzech
          ? "Zobrazit nsec"
          : "Show nsec";
    reveal.addEventListener("click", function () {
      content.removeChild(reveal);
      revealAccountSecret(content, isCzech);
    });
    content.appendChild(reveal);
  }
  panel.appendChild(content);
  document.body.appendChild(panel);
}

function refuse(feature: string): void {
  document.documentElement.setAttribute(UNSUPPORTED_ATTRIBUTE, feature);
  whenParsed(showUpdateMessage);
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
if (missing === undefined) whenParsed(loadBundles);
else refuse(missing);
