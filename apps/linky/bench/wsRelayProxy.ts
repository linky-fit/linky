import { createServer, connect, type Socket } from "node:net";

export interface WsRelayProxy {
  readonly url: string;
  readonly stats: () => {
    clientFrames: number;
    clientBytes: number;
    serverFrames: number;
    serverBytes: number;
  };
  readonly resetStats: () => void;
  readonly close: () => Promise<void>;
}

export const startWsRelayProxy = async (
  upstreamUrl: string,
  delayMs: number,
): Promise<WsRelayProxy> => {
  const target = new URL(upstreamUrl);
  const port = Number(target.port || (target.protocol === "wss:" ? 443 : 80));
  const zero = () => ({
    clientFrames: 0,
    clientBytes: 0,
    serverFrames: 0,
    serverBytes: 0,
  });
  let stats = zero();
  const sockets = new Set<Socket>();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const forward = (dst: Socket, buf: Buffer) => {
    if (delayMs <= 0) return void (!dst.destroyed && dst.write(buf));
    const t = setTimeout(() => {
      timers.delete(t);
      if (!dst.destroyed) dst.write(buf);
    }, delayMs);
    timers.add(t);
  };

  const server = createServer((client) => {
    const up = connect(port, target.hostname);
    sockets.add(client);
    sockets.add(up);
    const drop = () => {
      sockets.delete(client);
      sockets.delete(up);
      client.destroy();
      up.destroy();
    };
    client.on("data", (d: Buffer) => {
      stats.clientFrames += 1;
      stats.clientBytes += d.length;
      forward(up, d);
    });
    up.on("data", (d: Buffer) => {
      stats.serverFrames += 1;
      stats.serverBytes += d.length;
      forward(client, d);
    });
    client.on("close", drop);
    client.on("error", drop);
    up.on("close", drop);
    up.on("error", drop);
  });

  await new Promise<void>((res, rej) => {
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rej);
      res();
    });
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("bind failed");
  return {
    url: `ws://localhost:${addr.port}`,
    stats: () => ({ ...stats }),
    resetStats: () => {
      stats = zero();
    },
    close: async () => {
      for (const t of timers) clearTimeout(t);
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
};
