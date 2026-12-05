import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { apiFunctions } from "../server/functions";
import { createInspectorCollector } from "../server/inspectorCollector";
import { serveVercelFunction } from "../server/vercelFunction";

/**
 * The web dev loop: Expo's dev server on localhost at `--port`, which hands `/api/*` and
 * `/__inspector/*` (metro.config.cjs) to a server here that runs the functions
 * of api/ and the inspector collector, as Vercel and the Vite dev server do.
 */
const { values } = parseArgs({
  options: { port: { type: "string", default: "5290" } },
});
const port = Number(values.port);

const collector = await createInspectorCollector({
  directory: join(import.meta.dir, "..", ".inspector"),
  port,
  onError: (message) => console.error(message),
});

const server = createServer((req, res) => {
  void collector.middleware(req, res, () => {
    const name = new URL(req.url ?? "/", "http://localhost").pathname.match(
      /^\/api\/([^/]+)$/,
    )?.[1];
    const handler = name === undefined ? undefined : apiFunctions[name];
    if (handler === undefined) {
      res.statusCode = 404;
      res.end();
      return;
    }
    void serveVercelFunction(handler, req, res).catch((error: unknown) => {
      console.error(`/api/${name} failed: ${String(error)}`);
      res.statusCode = 500;
      res.end();
    });
  });
});
server.once("close", collector.close);
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("The dev API server listens on no port");
  const expo = spawn(
    join(import.meta.dir, "..", "node_modules", ".bin", "expo"),
    ["start", "--web", "--localhost", "--port", String(port)],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        LINKY_DEV_API_ORIGIN: `http://127.0.0.1:${address.port}`,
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
