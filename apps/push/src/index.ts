import { createPushDelivery, startWorkers } from "./delivery";
import * as http from "./http";
import { createStorage } from "./storage";

const cfg = http.loadConfig(Bun.env);
const storage = createStorage(cfg.storagePath);
const rateLimiter = http.createRateLimiter();
const push = createPushDelivery(cfg, storage);
const workers = startWorkers(cfg, storage, push);

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  storage.pruneChallenges(now);
  workers.pruneSeen(now);
  rateLimiter.prune(now);
}, 60_000);

const server = Bun.serve({
  port: cfg.port,
  maxRequestBodySize: http.MAX_REQUEST_BODY_BYTES,
  fetch: http.createHttpHandler(
    cfg,
    storage,
    rateLimiter,
    push.fcmDeliveryEnabled,
  ),
  error: (err: unknown) => http.errorResponse(cfg, null, err),
});

let shuttingDown = false;
const shutdown = async (sig: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[push] shutting down on ${sig}`);
  clearInterval(cleanupTimer);
  await workers.stop();
  storage.close();
  server.stop(true);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
console.info(
  `[push] listening on http://localhost:${server.port} with relays ${cfg.defaultRelays.map((r) => new URL(r).host).join(", ")}`,
);
