import { setGlobalRequestOptions } from "@cashu/cashu-ts";
import { createDatabase } from "./db";
import * as http from "./http";
import { createMinter, startWorker } from "./minter";

const config = http.loadConfig(Bun.env);
setGlobalRequestOptions({ requestTimeout: 10_000 });
const db = createDatabase(config.databaseUrl);
await db.migrate();
const minter = createMinter(db, config.seed);
const worker = startWorker(db, minter, config.workerIntervalMs);
const server = Bun.serve({
  port: config.port,
  maxRequestBodySize: http.MAX_REQUEST_BODY_BYTES,
  fetch: http.createHttpHandler({ config, db, minter }),
  error: () => http.failure(500, "Something went wrong..."),
});
let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[npubcash-v1] shutting down on ${signal}`);
  await server.stop();
  await worker.stop();
  await db.close();
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
console.info(`[npubcash-v1] listening on http://localhost:${server.port}`);
