import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { apiFunctions } from "../server/functions";
import { createInspectorCollector } from "../server/inspectorCollector";
import { serveVercelFunction } from "../server/vercelFunction";

const { values } = parseArgs({
  options: { port: { type: "string", default: "5290" } },
});
const port = Number(values.port);
const collector = await createInspectorCollector({
  directory: join(import.meta.dir, "..", ".inspector"),
  port,
  onError: (m) => console.error(m),
});

const server = createServer((req, res) => {
  void collector.middleware(req, res, () => {
    const name = new URL(req.url ?? "/", "http://localhost").pathname.match(
      /^\/api\/([^/]+)$/,
    )?.[1];
    const handler = name ? apiFunctions[name] : undefined;
    if (!handler) return void res.writeHead(404).end();
    void serveVercelFunction(handler, req, res).catch((e: unknown) => {
      console.error(`/api/${name} failed: ${String(e)}`);
      res.writeHead(500).end();
    });
  });
});
server.once("close", collector.close);
server.listen(0, "127.0.0.1", () => {
  const addr = server.address();
  if (!addr || typeof addr === "string")
    throw new Error("The dev API server listens on no port");
  const expo = spawn(
    join(import.meta.dir, "..", "node_modules", ".bin", "expo"),
    ["start", "--web", "--localhost", "--port", String(port)],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        LINKY_DEV_API_ORIGIN: `http://127.0.0.1:${addr.port}`,
      },
    },
  );
  const stop = () => expo.kill("SIGINT");
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  expo.once("exit", (code) => {
    server.closeAllConnections();
    server.close();
    process.exit(code ?? 0);
  });
});
