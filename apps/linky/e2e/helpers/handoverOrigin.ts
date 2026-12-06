import { readFile, stat } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import {
  connect,
  createServer as createTcpServer,
  type Socket,
} from "node:net";
import path from "node:path";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".map": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
};

const listen = async (server: Server | ReturnType<typeof createTcpServer>) => {
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("the server has no port");
  return address.port;
};

export interface HandoverOrigin {
  /** `http://localhost:<port>`, a secure context that keeps its storage and service worker across both builds. */
  readonly url: string;
  /** Which build the origin serves from now on. */
  readonly serve: (build: "release" | "head") => void;
  /** Every path the origin answered with 404, with the build that answered. */
  readonly notFound: ReadonlyArray<string>;
  readonly close: () => Promise<void>;
}

/**
 * One origin that serves the released Vite build's files as its deployment
 * did (a file or 404, no rewrite), or this checkout's Expo build by passing
 * every request to the e2e stack's web server, which routes as Vercel does.
 */
export const startHandoverOrigin = async ({
  releaseDist,
  headUrl,
}: {
  readonly releaseDist: string;
  readonly headUrl: string;
}): Promise<HandoverOrigin> => {
  let build: "release" | "head" = "release";
  const notFound: string[] = [];
  const head = new URL(headUrl);
  const server = createServer((incoming, outgoing) => {
    const pathname = new URL(incoming.url ?? "/", "http://origin").pathname;
    if (build === "head") {
      const proxied = request(
        {
          host: head.hostname,
          port: head.port,
          method: incoming.method,
          path: incoming.url,
          headers: { ...incoming.headers, host: head.host },
        },
        (answer) => {
          if (answer.statusCode === 404) notFound.push(`head ${pathname}`);
          outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(outgoing);
        },
      );
      proxied.on("error", () => outgoing.destroy());
      incoming.pipe(proxied);
      return;
    }
    void (async () => {
      const relative = path.normalize(decodeURIComponent(pathname));
      const file = path.join(
        releaseDist,
        relative === "/" ? "index.html" : relative,
      );
      const isFile =
        file.startsWith(releaseDist) &&
        (await stat(file).then(
          (entry) => entry.isFile(),
          () => false,
        ));
      if (!isFile) {
        notFound.push(`release ${pathname}`);
        outgoing.writeHead(404, { "content-type": "text/html" });
        outgoing.end("<!doctype html><title>404</title>");
        return;
      }
      outgoing.writeHead(200, {
        "content-type":
          CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
        ...(file.endsWith("index.html") ? { "cache-control": "no-store" } : {}),
      });
      outgoing.end(
        incoming.method === "HEAD" ? undefined : await readFile(file),
      );
    })();
  });
  const port = await listen(server);
  return {
    url: `http://localhost:${port}`,
    serve: (next) => {
      build = next;
    },
    notFound,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};

export interface SwitchableRelay {
  /** `ws://localhost:<port>`, which reaches the relay only while it is reachable. */
  readonly url: string;
  /** Cuts every connection and refuses new ones, or lets them through again. */
  readonly setReachable: (reachable: boolean) => void;
  readonly close: () => Promise<void>;
}

/** A TCP passage to the Evolu relay at `target` that the test can cut, as a network outage would. */
export const startSwitchableRelay = async (
  target: string,
): Promise<SwitchableRelay> => {
  const { hostname, port: targetPort } = new URL(target);
  let reachable = true;
  const open = new Set<Socket>();
  const server = createTcpServer((client) => {
    if (!reachable) {
      client.destroy();
      return;
    }
    const upstream = connect(Number(targetPort), hostname);
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on("close", () => open.delete(socket));
      socket.on("error", () => {
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  const port = await listen(server);
  return {
    url: `ws://localhost:${port}`,
    setReachable: (next) => {
      reachable = next;
      if (!next) for (const socket of open) socket.destroy();
    },
    close: () =>
      new Promise((resolve) => {
        for (const socket of open) socket.destroy();
        server.close(() => resolve());
      }),
  };
};
