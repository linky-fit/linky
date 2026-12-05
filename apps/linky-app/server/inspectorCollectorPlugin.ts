import path from "node:path";
import type { Plugin } from "vite";
import { createInspectorCollector } from "../../linky/server/inspectorCollector";

/** The inspector collector of apps/linky's dev server, on Vite's. */
export const inspectorCollector = (): Plugin => ({
  name: "inspector-collector",
  apply: "serve",
  async configureServer(server) {
    const collector = await createInspectorCollector({
      directory: path.join(server.config.root, ".inspector"),
      port: server.config.server.port ?? 5173,
      onError: (message) => server.config.logger.error(message),
    });
    server.httpServer?.once("close", collector.close);
    server.middlewares.use((req, res, next) => {
      void collector.middleware(req, res, next);
    });
  },
});
