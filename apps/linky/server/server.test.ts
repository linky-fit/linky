// @vitest-environment node
import { readdirSync } from "node:fs";
import fs from "node:fs/promises";
import {
  createServer,
  IncomingMessage,
  request,
  ServerResponse,
  type Server,
} from "node:http";
import { Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { routes } from "../src/navigation/routes";
import { apiFunctions } from "./functions";
import { createInspectorCollector } from "./inspectorCollector";
import { routeRequest } from "./vercelRoutes";

const report = JSON.stringify({
  client: "t",
  rows: [
    {
      at: 1,
      channel: "app.log",
      tag: "T",
      summary: "private diagnostic",
      links: {},
      payload: {},
    },
  ],
});

let server: Server;
let root: string;
let origin: string;
let rowsFile: string;
let collector: Awaited<ReturnType<typeof createInspectorCollector>>;
const portOf = () => {
  const a = server.address();
  if (!a || typeof a === "string") throw new Error("no port");
  return a.port;
};

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "linky-inspector-"));
  const dir = path.join(root, ".inspector");
  await fs.mkdir(dir, { mode: 0o755 });
  rowsFile = path.join(dir, "rows-0.ndjson");
  await fs.writeFile(rowsFile, "old", { mode: 0o644 });
  collector = await createInspectorCollector({
    directory: dir,
    port: 0,
    onError: () => {},
  });
  server = createServer(
    (req, res) =>
      void collector.middleware(req, res, () => void res.writeHead(404).end()),
  );
  server.once("close", collector.close);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${portOf()}`;
});

afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((r) => server?.close(r));
  if (root) await fs.rm(root, { recursive: true, force: true });
});

describe("inspector collector & vercel routes", () => {
  it("enforces same-origin, loopback host/peer, sec-fetch-site, and owner-only permissions", async () => {
    await fetch(`${origin}/__inspector/report`, {
      method: "POST",
      body: report,
    });
    const before = await fs.readFile(rowsFile, "utf8");
    for (const bad of [
      "https://attacker.example",
      "null",
      "http://localhost:1234",
    ])
      for (const [ep, method] of [
        ["events", "GET"],
        ["stream", "GET"],
        ["clear", "POST"],
        ["report", "POST"],
      ]) {
        const res = await fetch(`${origin}/__inspector/${ep}`, {
          method,
          headers: { Origin: bad, "Content-Type": "text/plain" },
          ...(method === "POST" ? { body: report } : {}),
          signal: AbortSignal.timeout(2000),
        });
        expect([
          res.status,
          res.headers.get("Access-Control-Allow-Origin"),
        ]).toEqual([403, null]);
        expect(await res.text()).not.toContain("private diagnostic");
      }
    expect(await fs.readFile(rowsFile, "utf8")).toBe(before);

    for (const s of ["cross-site", "same-site"])
      expect(
        (
          await fetch(`${origin}/__inspector/clear`, {
            method: "POST",
            headers: { "Sec-Fetch-Site": s },
          })
        ).status,
      ).toBe(403);
    const ok = await fetch(`${origin}/__inspector/events`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("private diagnostic");

    for (const host of [
      "attacker.example",
      "192.168.1.205:5290",
      "app.localhost:5290",
    ])
      expect(
        await new Promise<number | undefined>((res, rej) =>
          request(
            {
              host: "127.0.0.1",
              port: portOf(),
              path: "/__inspector/events",
              headers: { Host: host },
            },
            (r) => (r.resume(), res(r.statusCode)),
          )
            .on("error", rej)
            .end(),
        ),
      ).toBe(403);

    for (const [peer, headers, code] of [
      ["192.168.1.205", { host: "localhost:5173" }, 403],
      ["::ffff:192.168.1.205", { host: "localhost:5173" }, 403],
      ["::ffff:127.0.0.1", { host: "localhost:5173" }, 200],
      ["::ffff:127.0.0.1", { host: "attacker.example" }, 403],
      ["::1", { host: "localhost:5173" }, 200],
      ["::1", { host: "attacker.example" }, 403],
      ["127.0.0.1", { ":authority": "localhost:5173" }, 200],
      ["127.0.0.1", { ":authority": "attacker.example" }, 403],
    ] as const) {
      const sock = new Socket();
      Object.defineProperty(sock, "remoteAddress", { value: peer });
      const req = new IncomingMessage(sock);
      req.method = "GET";
      req.url = "/__inspector/events";
      req.headers = headers;
      const res = new ServerResponse(req);
      await collector.middleware(req, res, () => (res.statusCode = 404));
      sock.destroy();
      expect(res.statusCode).toBe(code);
    }
    expect([
      (await fs.stat(path.dirname(rowsFile))).mode & 0o777,
      (await fs.stat(rowsFile)).mode & 0o777,
    ]).toEqual([0o700, 0o600]);
  });

  it("routes api functions, SPA pages, static files, 404s, wasm mime, and security headers", () => {
    const files = new Set([
      "/index.html",
      "/sw.js",
      "/manifest.webmanifest",
      "/_expo/static/js/web/entry-0123.js",
      "/assets/__node_modules/@evolu/sqlite-wasm/dist/wasm/sqlite3.0123.wasm",
    ]);
    const route = (p: string) =>
      routeRequest(p, {
        isFile: (f) => files.has(f),
        functions: new Set(Object.keys(apiFunctions)),
      });
    const apis = readdirSync(path.join(import.meta.dirname, "../api"))
      .filter((f) => !f.startsWith("_"))
      .map((f) => f.replace(/\.ts$/, ""));
    expect(Object.keys(apiFunctions).sort()).toEqual(apis.sort());
    for (const n of apis)
      expect(route(`/api/${n}`).target).toEqual({ _tag: "Function", name: n });
    expect(
      route(
        "/assets/__node_modules/@evolu/sqlite-wasm/dist/wasm/sqlite3.0123.wasm",
      ).headers.get("Content-Type"),
    ).toBe("application/wasm");
    for (const p of [
      "/",
      "/restore",
      "/no-such",
      "/contacts/",
      ...Object.values(routes).map(({ pattern }) =>
        pattern.replace(/\[[^\]]+\]/g, "0123456789abcdef"),
      ),
    ]) {
      const r = route(p);
      expect([r.target, r.headers.get("Cache-Control")]).toEqual([
        { _tag: "File", path: "/index.html" },
        "no-store",
      ]);
    }
    for (const p of [
      "/api/missing",
      "/api/lnurlp/extra",
      "/_expo/static/js/web/missing.js",
      "/assets/missing.png",
      "/missing.js",
      "/favicon.ico",
      "/sw.js.map",
      "/.well-known/assetlinks.json",
    ])
      expect(route(p).target).toEqual({ _tag: "NotFound" });
    for (const p of [
      "/sw.js",
      "/manifest.webmanifest",
      "/_expo/static/js/web/entry-0123.js",
    ])
      expect([route(p).target, route(p).headers.get("Cache-Control")]).toEqual([
        { _tag: "File", path: p },
        null,
      ]);
    for (const p of ["/", "/contacts", "/api/lnurlp", "/sw.js", "/api/missing"])
      expect(Object.fromEntries(route(p).headers)).toMatchObject({
        "content-security-policy": "frame-ancestors 'none'",
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "permissions-policy":
          "geolocation=(), microphone=(), payment=(), usb=(), camera=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self)",
        "strict-transport-security": "max-age=63072000; includeSubDomains",
      });
  });
});
