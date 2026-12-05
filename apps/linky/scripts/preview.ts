import { statSync } from "node:fs";
import { createServer } from "node:http";
import { join, normalize } from "node:path";
import { parseArgs } from "node:util";
import { apiFunctions } from "../server/functions";
import { serveVercelFunction } from "../server/vercelFunction";
import { routeRequest, vercelConfig } from "../server/vercelRoutes";

/**
 * Serves the web export the way apps/linky/vercel.json deploys it: its
 * headers and rewrites, and the functions of api/. `bun run preview` after
 * `bun run build`; the journey stack serves its builds with it, `--dir`
 * naming another export than the deployed one.
 */
const { values } = parseArgs({
  options: {
    port: { type: "string", default: "4173" },
    host: { type: "string", default: "localhost" },
    dir: { type: "string", default: vercelConfig.outputDirectory },
  },
});
const output = join(import.meta.dir, "..", values.dir);
const functions = new Set(Object.keys(apiFunctions));

const isFile = (path: string): boolean => {
  const file = normalize(join(output, path));
  if (!file.startsWith(`${output}/`)) return false;
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

createServer((req, res) => {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.statusCode = 400;
    res.end();
    return;
  }
  const { target, headers } = routeRequest(pathname, {
    isFile: (path) => isFile(path === pathname ? decoded : path),
    functions,
  });
  headers.forEach((value, key) => res.setHeader(key, value));
  switch (target._tag) {
    case "Function": {
      const handler = apiFunctions[target.name];
      if (handler === undefined) break;
      void serveVercelFunction(handler, req, res).catch(() => {
        res.statusCode = 500;
        res.end();
      });
      return;
    }
    case "File": {
      const file = Bun.file(
        join(output, target.path === pathname ? decoded : target.path),
      );
      if (!res.hasHeader("Content-Type"))
        res.setHeader("Content-Type", file.type);
      if (!res.hasHeader("Cache-Control"))
        res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
      void file.bytes().then((bytes) => res.end(bytes));
      return;
    }
    case "NotFound":
      break;
  }
  res.statusCode = 404;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end("The page could not be found");
}).listen(Number(values.port), values.host, () => {
  console.log(`Serving ${output} at http://${values.host}:${values.port}`);
});
