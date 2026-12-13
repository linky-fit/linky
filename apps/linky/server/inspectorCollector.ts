import fs from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import path from "node:path";
import { TLSSocket } from "node:tls";
import {
  INSPECTOR_CLEAR_PATH,
  INSPECTOR_EVENTS_PATH,
  INSPECTOR_REPORT_PATH,
  INSPECTOR_STREAM_PATH,
  isInspectorChannel,
  parseInspectorRow,
  type CollectedInspectorRow,
  type InspectorRow,
} from "../../../packages/linky-core/src/inspector/inspectorRows";
import {
  createInspectorStore,
  INSPECTOR_MAX_ROWS,
  INSPECTOR_QUERY_DEFAULT_LIMIT,
  type InspectorQuery,
} from "../../../packages/linky-core/src/inspector/inspectorStore";

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const num = (v: string | null, fb: number) => {
  const n = v?.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fb;
};
const isLoopback = (addr: string) =>
  addr === "localhost" ||
  addr === "::1" ||
  (isIP(addr) === 4 && addr.startsWith("127."));

const isAllowed = (req: IncomingMessage): boolean => {
  const peer = (req.socket.remoteAddress ?? "").replace(
    /^::ffff:(?=\d+\.)/,
    "",
  );
  const auth = req.headers[":authority"];
  const host =
    req.headers.host ?? (typeof auth === "string" ? auth : undefined);
  if (!isLoopback(peer) || !host || !URL.canParse(`http://${host}`))
    return false;
  if (!isLoopback(new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "")))
    return false;
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none")
    return false;
  const origin = req.headers.origin;
  return (
    origin === undefined ||
    origin === `${req.socket instanceof TLSSocket ? "https" : "http"}://${host}`
  );
};

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value));
};

const readBody = async (req: IncomingMessage): Promise<string | null> => {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    if (!Buffer.isBuffer(chunk))
      throw new Error("Unexpected request body chunk");
    if ((bytes += chunk.byteLength) > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

const parseReport = (body: string) => {
  try {
    const val: unknown = JSON.parse(body);
    if (
      typeof val !== "object" ||
      !val ||
      Array.isArray(val) ||
      !("rows" in val) ||
      !Array.isArray(val.rows)
    )
      return null;
    const client =
      "client" in val && typeof val.client === "string"
        ? val.client
        : "unknown";
    const rows = val.rows
      .map(parseInspectorRow)
      .filter((r): r is InspectorRow => r !== null);
    return { client, rows };
  } catch {
    return null;
  }
};

const sseFrame = (r: CollectedInspectorRow) =>
  `id: ${r.id}\ndata: ${JSON.stringify(r)}\n\n`;

export interface InspectorCollector {
  readonly middleware: (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ) => Promise<void>;
  readonly close: () => void;
}

export const createInspectorCollector = async ({
  directory,
  port,
  onError,
}: {
  readonly directory: string;
  readonly port: number;
  readonly onError: (message: string) => void;
}): Promise<InspectorCollector> => {
  const rowsFile = path.join(directory, `rows-${port}.ndjson`);
  const store = createInspectorStore();
  const sse = new Set<ServerResponse>();
  let queue = Promise.resolve();

  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.chmod(directory, 0o700);
  await fs.writeFile(rowsFile, "", { encoding: "utf8", mode: 0o600 });
  await fs.chmod(rowsFile, 0o600);

  const enqueue = (op: () => Promise<void>) => {
    const next = queue.then(op);
    queue = next.catch(() => {});
    return next;
  };
  const sendSse = (c: ServerResponse, val: string) => {
    if (c.destroyed || c.writableEnded) return void sse.delete(c);
    try {
      c.write(val);
    } catch {
      sse.delete(c);
      c.end();
    }
  };
  const hb = setInterval(() => {
    for (const c of sse) sendSse(c, ":hb\n\n");
  }, 25_000);

  return {
    close: () => {
      clearInterval(hb);
      for (const c of sse) c.end();
      sse.clear();
    },
    middleware: async (req, res, next) => {
      const reqUrl = req.url ?? "";
      if (!reqUrl.startsWith("/__inspector")) return next();
      res.removeHeader("Access-Control-Allow-Origin");
      if (!isAllowed(req))
        return json(res, 403, {
          error: "Inspector requests must be same-origin",
        });
      if (req.method === "OPTIONS") return void res.writeHead(204).end();

      const parsed = new URL(reqUrl, "http://localhost");
      const sp = parsed.searchParams;
      const route = `${req.method} ${parsed.pathname}`;

      if (route === `POST ${INSPECTOR_REPORT_PATH}`) {
        try {
          const body = await readBody(req);
          if (body === null)
            return json(res, 413, { error: "Request body is too large" });
          const report = parseReport(body);
          if (!report)
            return json(res, 400, { error: "Expected {client, rows} JSON" });
          const appended = store.append(report.client, report.rows);
          if (appended.length > 0) {
            await enqueue(() =>
              fs.appendFile(
                rowsFile,
                appended.map((r) => `${JSON.stringify(r)}\n`).join(""),
                "utf8",
              ),
            );
            for (const row of appended) {
              const frame = sseFrame(row);
              for (const c of sse) sendSse(c, frame);
            }
          }
          res.writeHead(204).end();
        } catch (e) {
          onError(`Inspector report failed: ${String(e)}`);
          if (!res.headersSent)
            json(res, 500, { error: "Could not collect rows" });
          else res.end();
        }
        return;
      }
      if (route === `GET ${INSPECTOR_EVENTS_PATH}`) {
        const ch = sp.get("channel");
        const client = sp.get("client");
        const q: InspectorQuery = {
          cursor: num(sp.get("cursor"), 0),
          limit: Math.min(
            INSPECTOR_MAX_ROWS,
            Math.max(
              0,
              Math.floor(num(sp.get("limit"), INSPECTOR_QUERY_DEFAULT_LIMIT)),
            ),
          ),
          ...(isInspectorChannel(ch) ? { channel: ch } : {}),
          ...(client ? { client } : {}),
        };
        return json(res, 200, store.query(q));
      }
      if (route === `GET ${INSPECTOR_STREAM_PATH}`) {
        const hdr = req.headers["last-event-id"];
        const cursor = num(
          (Array.isArray(hdr) ? hdr[0] : hdr) ?? sp.get("cursor"),
          0,
        );
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
        });
        res.flushHeaders();
        for (const row of store.query({ cursor }).rows)
          sendSse(res, sseFrame(row));
        sse.add(res);
        req.once("close", () => sse.delete(res));
        return;
      }
      if (route === `POST ${INSPECTOR_CLEAR_PATH}`) {
        try {
          store.clear();
          await enqueue(() => fs.writeFile(rowsFile, "", "utf8"));
          res.writeHead(204).end();
        } catch (e) {
          onError(`Inspector clear failed: ${String(e)}`);
          json(res, 500, { error: "Could not clear rows" });
        }
        return;
      }
      res.writeHead(404).end("Not found");
    },
  };
};
