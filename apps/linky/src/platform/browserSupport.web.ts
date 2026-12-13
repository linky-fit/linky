/* ES5-only browser support gate inlined before bundles by scripts/buildBootShell.ts. */
declare const LINKY_BUNDLES: ReadonlyArray<string>;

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

function hasProps(v: unknown): v is Record<string, unknown> {
  return (typeof v === "object" && v !== null) || typeof v === "function";
}

function storedSecret(key: string): string | null {
  try {
    var v = (localStorage.getItem(key) || "").trim();
    return v === "" ? null : v;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- ES5 catch needs binding
  } catch (e) {
    return null;
  }
}

function accountSecret(): { kind: "seed" | "nsec"; value: string } | null {
  var seed = storedSecret("linky.nostr_slip39_seed");
  if (seed !== null) return { kind: "seed", value: seed };
  var nsec = storedSecret("linky.nostr_nsec");
  return nsec === null ? null : { kind: "nsec", value: nsec };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  css: string,
  text?: string,
) {
  var node = document.createElement(tag);
  node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showUpdateMessage(): void {
  if (document.getElementById("linky-update-browser")) return;
  var cs = (navigator.language || "").toLowerCase().indexOf("cs") === 0;
  var panel = el(
    "div",
    "position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;overflow:auto;display:flex;align-items:center;justify-content:center;padding:24px;background:#070b14;color:#f9fbfc;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;text-align:center",
  );
  panel.id = "linky-update-browser";
  var content = el("div", "max-width:420px");
  content.appendChild(
    el(
      "h1",
      "font-size:20px;margin:0 0 14px",
      cs ? "Aktualizujte prohlížeč" : "Update your browser",
    ),
  );
  content.appendChild(
    el(
      "p",
      "font-size:14px;line-height:1.5;opacity:.85;margin:0",
      cs
        ? "Tento prohlížeč je na Linky příliš starý. Aktualizujte ho na nejnovější verzi a otevřete Linky znovu. Vaše data zůstanou v tomto zařízení uložená."
        : "This browser is too old for Linky. Update it to the latest version and open Linky again. Your data stays saved on this device.",
    ),
  );
  var secret = accountSecret();
  if (secret !== null) {
    var reveal = el(
      "button",
      "margin-top:24px;padding:10px 18px;border:1px solid #f9fbfc;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:14px;cursor:pointer",
      secret.kind === "seed"
        ? cs
          ? "Zobrazit obnovovací seed"
          : "Show recovery seed"
        : cs
          ? "Zobrazit nsec"
          : "Show nsec",
    );
    reveal.id = "linky-show-account-secret";
    reveal.type = "button";
    reveal.addEventListener("click", function () {
      content.removeChild(reveal);
      var s = accountSecret();
      if (s === null) return;
      content.appendChild(
        el(
          "p",
          "font-size:14px;line-height:1.5;margin:24px 0 8px",
          s.kind === "seed"
            ? cs
              ? "Tato slova otevřou váš účet v aktuálním prohlížeči nebo na jiném zařízení. Nikomu je neukazujte."
              : "These words open your account in an up-to-date browser or on another device. Show them to no one."
            : cs
              ? "Tento klíč otevře váš účet v aktuálním prohlížeči nebo na jiném zařízení. Nikomu ho neukazujte."
              : "This key opens your account in an up-to-date browser or on another device. Show it to no one.",
        ),
      );
      var val = el(
        "p",
        "font-family:ui-monospace,Menlo,Consolas,monospace;font-size:15px;line-height:1.6;margin:0;padding:12px;border-radius:8px;background:#141a28;word-break:break-word;-webkit-user-select:all;user-select:all",
        s.value,
      );
      val.id = "linky-account-secret";
      content.appendChild(val);
    });
    content.appendChild(reveal);
  }
  panel.appendChild(content);
  document.body.appendChild(panel);
}

var whenParsed = function (run: () => void) {
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", run);
  else run();
};

var missing = REQUIRED_FEATURES.filter(function (path) {
  return (
    typeof path.split(".").reduce(function (v: unknown, k) {
      return hasProps(v) ? v[k] : undefined;
    }, window) !== "function"
  );
})[0];

if (missing === undefined) {
  whenParsed(function () {
    LINKY_BUNDLES.forEach(function (src) {
      var script = document.createElement("script");
      script.src = src;
      script.async = false;
      document.body.appendChild(script);
    });
  });
} else {
  document.documentElement.setAttribute("data-linky-unsupported", missing);
  whenParsed(showUpdateMessage);
}
