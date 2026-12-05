import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export interface RelayProxyStats {
  readonly clientFrames: number;
  readonly clientBytes: number;
  readonly serverFrames: number;
  readonly serverBytes: number;
}

export interface WsRelayProxy {
  readonly url: string;
  readonly stats: () => RelayProxyStats;
  readonly resetStats: () => void;
  readonly close: () => Promise<void>;
}

interface ParsedFrame {
  readonly fin: boolean;
  readonly opcode: number;
  readonly payload: Buffer;
  readonly totalLength: number;
}

const parseClientFrame = (buf: Buffer): ParsedFrame | null => {
  if (buf.length < 2) return null;
  const first = buf[0] ?? 0;
  const second = buf[1] ?? 0;
  const fin = (first & 0x80) !== 0;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let length = second & 0x7f;
  let offset = 2;

  if (length === 126) {
    if (buf.length < offset + 2) return null;
    length = buf.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    if (buf.length < offset + 8) return null;
    length = Number(buf.readBigUInt64BE(offset));
    offset += 8;
  }

  const maskLen = masked ? 4 : 0;
  const totalLength = offset + maskLen + length;
  if (buf.length < totalLength) return null;

  const payload = Buffer.allocUnsafe(length);
  if (masked) {
    const mask = buf.subarray(offset, offset + 4);
    const dataOffset = offset + 4;
    for (let i = 0; i < length; i += 1) {
      payload[i] = (buf[dataOffset + i] ?? 0) ^ (mask[i % 4] ?? 0);
    }
  } else {
    buf.copy(payload, 0, offset, offset + length);
  }
  return { fin, opcode, payload, totalLength };
};

const encodeServerFrame = (opcode: number, payload: Buffer): Buffer => {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65_536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
};

const schedulePipelined = (
  delayMs: number,
  run: () => void,
  timers: Set<ReturnType<typeof setTimeout>>,
): void => {
  if (delayMs <= 0) {
    run();
    return;
  }
  const timer = setTimeout(() => {
    timers.delete(timer);
    run();
  }, delayMs);
  timers.add(timer);
};

/**
 * Transparent RFC 6455 WebSocket proxy in front of the local Evolu relay.
 * Adds one-way `delayMs` per direction (2 * delayMs RTT) while counting client
 * and server binary frames. Works for SharedWorker WebSockets that Playwright's
 * page-level `routeWebSocket` does not intercept.
 */
export const startWsRelayProxy = async (
  upstreamUrl: string,
  delayMs: number,
): Promise<WsRelayProxy> => {
  let clientFrames = 0;
  let clientBytes = 0;
  let serverFrames = 0;
  let serverBytes = 0;

  const sockets = new Set<Duplex>();
  const upstreams = new Set<WebSocket>();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const server = createServer((_req, res) => {
    res.writeHead(426, { "content-type": "text/plain" });
    res.end("Upgrade Required");
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const keyHeader = req.headers["sec-websocket-key"];
    const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = createHash("sha1")
      .update(`${key}${WS_GUID}`)
      .digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );

    sockets.add(socket);
    const upstream = new WebSocket(upstreamUrl);
    upstream.binaryType = "arraybuffer";
    upstreams.add(upstream);

    const queuedToUpstream: Array<{ opcode: number; data: Buffer }> = [];
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      sockets.delete(socket);
      upstreams.delete(upstream);
      if (
        upstream.readyState === WebSocket.OPEN ||
        upstream.readyState === WebSocket.CONNECTING
      ) {
        upstream.close();
      }
      if (!socket.destroyed) socket.destroy();
    };

    const sendToUpstream = (opcode: number, data: Buffer) => {
      if (closed) return;
      if (upstream.readyState === WebSocket.CONNECTING) {
        queuedToUpstream.push({ opcode, data });
        return;
      }
      if (upstream.readyState !== WebSocket.OPEN) return;
      if (opcode === 0x1) upstream.send(data.toString("utf8"));
      else upstream.send(data);
    };

    upstream.addEventListener("open", () => {
      while (
        queuedToUpstream.length > 0 &&
        upstream.readyState === WebSocket.OPEN
      ) {
        const next = queuedToUpstream.shift();
        if (!next) break;
        sendToUpstream(next.opcode, next.data);
      }
    });

    upstream.addEventListener("message", (event) => {
      let opcode = 0x2;
      let payload: Buffer;
      if (typeof event.data === "string") {
        opcode = 0x1;
        payload = Buffer.from(event.data, "utf8");
      } else if (event.data instanceof ArrayBuffer) {
        payload = Buffer.from(event.data);
      } else if (event.data instanceof Uint8Array) {
        payload = Buffer.from(
          event.data.buffer,
          event.data.byteOffset,
          event.data.byteLength,
        );
      } else {
        return;
      }
      serverFrames += 1;
      serverBytes += payload.length;
      const frame = encodeServerFrame(opcode, payload);
      schedulePipelined(
        delayMs,
        () => {
          if (!closed && !socket.destroyed) socket.write(frame);
        },
        timers,
      );
    });

    upstream.addEventListener("close", cleanup);
    upstream.addEventListener("error", cleanup);

    let buffer: Buffer = Buffer.alloc(0);
    let fragmentOpcode = 0;
    let fragments: Buffer[] = [];

    const onChunk = (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      while (buffer.length > 0) {
        const parsed = parseClientFrame(buffer);
        if (parsed === null) break;
        buffer = buffer.subarray(parsed.totalLength);

        if (parsed.opcode === 0x8) {
          cleanup();
          return;
        }
        if (parsed.opcode === 0x9) {
          if (!socket.destroyed) {
            socket.write(encodeServerFrame(0x0a, parsed.payload));
          }
          continue;
        }
        if (parsed.opcode === 0x0a) continue;

        let messageOpcode = parsed.opcode;
        let messagePayload = parsed.payload;
        if (!parsed.fin) {
          if (parsed.opcode !== 0x0) fragmentOpcode = parsed.opcode;
          fragments.push(parsed.payload);
          continue;
        }
        if (parsed.opcode === 0x0) {
          fragments.push(parsed.payload);
          messageOpcode = fragmentOpcode;
          messagePayload = Buffer.concat(fragments);
          fragments = [];
          fragmentOpcode = 0;
        }

        clientFrames += 1;
        clientBytes += messagePayload.length;
        schedulePipelined(
          delayMs,
          () => sendToUpstream(messageOpcode, messagePayload),
          timers,
        );
      }
    };

    socket.on("data", (data: Buffer | string) => {
      onChunk(typeof data === "string" ? Buffer.from(data) : data);
    });
    socket.on("close", cleanup);
    socket.on("error", cleanup);
    if (head.length > 0) onChunk(head);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  if (addr === null || typeof addr === "string") {
    throw new Error("ws relay proxy failed to bind to a TCP port");
  }

  return {
    url: `ws://localhost:${addr.port}`,
    stats: () => ({ clientFrames, clientBytes, serverFrames, serverBytes }),
    resetStats: () => {
      clientFrames = 0;
      clientBytes = 0;
      serverFrames = 0;
      serverBytes = 0;
    },
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const upstream of upstreams) upstream.close();
      upstreams.clear();
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
};
