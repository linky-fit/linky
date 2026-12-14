import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { routes } from "../src/navigation/routes";
import { apiFunctions } from "./functions";
import { routeRequest } from "./vercelRoutes";

const exported = new Set([
  "/index.html",
  "/sw.js",
  "/manifest.webmanifest",
  "/icon.svg",
  "/_expo/static/js/web/entry-0123.js",
  "/assets/__node_modules/@evolu/sqlite-wasm/dist/wasm/sqlite3.0123.wasm",
]);
const route = (pathname: string) =>
  routeRequest(pathname, {
    isFile: (path) => exported.has(path),
    functions: new Set(Object.keys(apiFunctions)),
  });

const appPaths = [
  "/",
  "/restore",
  "/no-such-screen",
  "/contacts/",
  ...Object.values(routes).map(({ pattern }) =>
    pattern.replace(/\[[^\]]+\]/g, "0123456789abcdef"),
  ),
];

describe("vercel.json", () => {
  it("routes every function of api/, where Vercel deploys each file not named _*", () => {
    const files = readdirSync(join(import.meta.dirname, "../api"))
      .filter((file) => !file.startsWith("_"))
      .map((file) => file.replace(/\.ts$/, ""));
    expect(Object.keys(apiFunctions).sort()).toEqual(files.sort());
    for (const name of files)
      expect(route(`/api/${name}`).target).toEqual({ _tag: "Function", name });
  });

  it.each(appPaths)("opens the app, uncached, at %s", (pathname) => {
    const { target, headers } = route(pathname);
    expect(target).toEqual({ _tag: "File", path: "/index.html" });
    expect(headers.get("Cache-Control")).toBe("no-store");
  });

  it("does not cache index.html", () => {
    expect(route("/index.html").headers.get("Cache-Control")).toBe("no-store");
  });

  it.each([
    "/api/missing",
    "/api/lnurlp/extra",
    "/_expo/static/js/web/missing.js",
    "/assets/missing.png",
    "/missing.js",
    "/missing.wasm",
    "/favicon.ico",
    "/sw.js.map",
    "/.well-known/assetlinks.json",
  ])("never answers %s with the app", (pathname) => {
    expect(route(pathname).target).toEqual({ _tag: "NotFound" });
  });

  it.each([
    "/sw.js",
    "/manifest.webmanifest",
    "/_expo/static/js/web/entry-0123.js",
  ])("serves %s as itself, with the default caching", (pathname) => {
    const { target, headers } = route(pathname);
    expect(target).toEqual({ _tag: "File", path: pathname });
    expect(headers.get("Cache-Control")).toBeNull();
  });

  it("serves wasm as application/wasm", () => {
    const wasm = [...exported].find((path) => path.endsWith(".wasm")) ?? "";
    expect(route(wasm).headers.get("Content-Type")).toBe("application/wasm");
  });

  it.each(["/", "/contacts", "/api/lnurlp", "/sw.js", "/api/missing"])(
    "sends the security headers with %s",
    (pathname) => {
      expect(Object.fromEntries(route(pathname).headers)).toMatchObject({
        "content-security-policy": "frame-ancestors 'none'",
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "permissions-policy":
          "geolocation=(), microphone=(self), payment=(), usb=(), camera=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self)",
        "strict-transport-security": "max-age=63072000; includeSubDomains",
      });
    },
  );
});
