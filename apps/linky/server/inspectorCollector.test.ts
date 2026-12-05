// @vitest-environment node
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
import { createInspectorCollector } from "./inspectorCollector";

const report = JSON.stringify({
  client: "access-test",
  rows: [
    {
      at: 1,
      channel: "app.log",
      tag: "AccessTest",
      summary: "private diagnostic",
      links: {},
      payload: { message: "private diagnostic" },
    },
  ],
});

let server: Server;
let root: string;
let origin: string;
let rowsFile: string;
let collector: Awaited<ReturnType<typeof createInspectorCollector>>;

const portOf = (listening: Server): number => {
  const address = listening.address();
  if (address === null || typeof address === "string")
    throw new Error("The server listens on no port");
  return address.port;
};

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "linky-inspector-"));
  const directory = path.join(root, ".inspector");
  await fs.mkdir(directory, { mode: 0o755 });
  rowsFile = path.join(directory, "rows-0.ndjson");
  await fs.writeFile(rowsFile, "old session", { mode: 0o644 });
  collector = await createInspectorCollector({
    directory,
    port: 0,
    onError: () => undefined,
  });
  server = createServer((req, res) => {
    void collector.middleware(req, res, () => {
      res.statusCode = 404;
      res.end();
    });
  });
  server.once("close", collector.close);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${portOf(server)}`;
});

afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve));
  if (root) await fs.rm(root, { recursive: true, force: true });
});

describe("inspector HTTP access", () => {
  it("keeps same-origin reporting, reading, streaming and clearing working", async () => {
    const headers = {
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
    };
    expect(
      (
        await fetch(`${origin}/__inspector/report`, {
          method: "POST",
          headers,
          body: report,
        })
      ).status,
    ).toBe(204);
    const events = await fetch(`${origin}/__inspector/events`, { headers });
    expect(events.status).toBe(200);
    expect(await events.text()).toContain("private diagnostic");
    const controller = new AbortController();
    const stream = await fetch(`${origin}/__inspector/stream`, {
      headers,
      signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    const frame = await stream.body?.getReader().read();
    expect(new TextDecoder().decode(frame?.value)).toContain(
      "private diagnostic",
    );
    controller.abort();
    expect(
      (await fetch(`${origin}/__inspector/clear`, { method: "POST", headers }))
        .status,
    ).toBe(204);
    expect(await fs.readFile(rowsFile, "utf8")).toBe("");
  });

  it("rejects foreign, opaque and other localhost origins before reads or writes", async () => {
    await fetch(`${origin}/__inspector/report`, {
      method: "POST",
      body: report,
    });
    const before = await fs.readFile(rowsFile, "utf8");
    for (const foreignOrigin of [
      "https://attacker.example",
      "null",
      "http://localhost:1234",
    ]) {
      for (const [endpoint, method] of [
        ["events", "GET"],
        ["stream", "GET"],
        ["clear", "POST"],
        ["report", "POST"],
      ]) {
        const response = await fetch(`${origin}/__inspector/${endpoint}`, {
          method,
          headers: { Origin: foreignOrigin, "Content-Type": "text/plain" },
          ...(method === "POST" ? { body: report } : {}),
          signal: AbortSignal.timeout(2000),
        });
        expect(response.status, `${foreignOrigin} ${endpoint}`).toBe(403);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
        expect(await response.text()).not.toContain("private diagnostic");
      }
    }
    expect(await fs.readFile(rowsFile, "utf8")).toBe(before);
  });

  it("rejects cross-site requests without Origin while allowing curl", async () => {
    for (const site of ["cross-site", "same-site"]) {
      const response = await fetch(`${origin}/__inspector/clear`, {
        method: "POST",
        headers: { "Sec-Fetch-Site": site },
      });
      expect(response.status).toBe(403);
    }
    const response = await fetch(`${origin}/__inspector/events`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("private diagnostic");
  });

  it("cannot bypass the origin check with a CORS preflight", async () => {
    const foreignOrigin = "http://localhost:1234";
    const preflight = await fetch(`${origin}/__inspector/clear`, {
      method: "OPTIONS",
      headers: {
        Origin: foreignOrigin,
        "Access-Control-Request-Method": "POST",
      },
    });
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const response = await fetch(`${origin}/__inspector/clear`, {
      method: "POST",
      headers: { Origin: foreignOrigin },
    });
    expect(response.status).toBe(403);
  });

  const statusFor = (host: string) =>
    new Promise<number | undefined>((resolve, reject) =>
      request(
        {
          host: "127.0.0.1",
          port: portOf(server),
          path: "/__inspector/events",
          headers: { Host: host },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      )
        .on("error", reject)
        .end(),
    );

  it.each([
    "attacker.example",
    "192.168.1.205:5290",
    "100.81.25.53:5290",
    "[fe80::1]:5290",
    "10.0.2.2:5290",
    "app.localhost:5290",
  ])(
    "refuses the host %s, so another device or a DNS-rebound name cannot read",
    async (host) => {
      expect(await statusFor(host)).toBe(403);
    },
  );

  it.each(["localhost:5290", "127.0.0.1:5290", "[::1]:5290"])(
    "answers the loopback host %s",
    async (host) => {
      expect(await statusFor(host)).toBe(200);
    },
  );

  /** The collector's answer to a request from `peer` naming `headers`, as a server on every interface would pass it. */
  const statusFrom = async (
    peer: string,
    headers: IncomingMessage["headers"],
  ): Promise<number> => {
    const socket = new Socket();
    Object.defineProperty(socket, "remoteAddress", { value: peer });
    const req = new IncomingMessage(socket);
    req.method = "GET";
    req.url = "/__inspector/events";
    req.headers = headers;
    const res = new ServerResponse(req);
    await collector.middleware(req, res, () => {
      res.statusCode = 404;
    });
    socket.destroy();
    return res.statusCode;
  };

  it.each(["192.168.1.205", "::ffff:192.168.1.205", "fe80::1"])(
    "refuses the peer %s although it names a loopback host",
    async (peer) => {
      expect(await statusFrom(peer, { host: "localhost:5173" })).toBe(403);
    },
  );

  it.each(["127.0.0.1", "::ffff:127.0.0.1", "::1"])(
    "answers the loopback peer %s naming a loopback host, and refuses it naming another",
    async (peer) => {
      expect(await statusFrom(peer, { host: "localhost:5173" })).toBe(200);
      expect(await statusFrom(peer, { host: "attacker.example" })).toBe(403);
    },
  );

  it("reads the host of an HTTP/2 request from :authority", async () => {
    expect(
      await statusFrom("127.0.0.1", { ":authority": "localhost:5173" }),
    ).toBe(200);
    expect(
      await statusFrom("127.0.0.1", { ":authority": "attacker.example" }),
    ).toBe(403);
  });

  it("restricts existing log files and their directory to their owner", async () => {
    expect((await fs.stat(path.dirname(rowsFile))).mode & 0o777).toBe(0o700);
    expect((await fs.stat(rowsFile)).mode & 0o777).toBe(0o600);
  });
});
