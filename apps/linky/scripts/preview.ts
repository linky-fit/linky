import { statSync } from "node:fs";
import { createServer } from "node:http";
import { join, normalize } from "node:path";
import { parseArgs } from "node:util";
import { apiFunctions } from "../server/functions";
import { serveVercelFunction } from "../server/vercelFunction";
import { routeRequest, vercelConfig } from "../server/vercelRoutes";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "4173" },
    host: { type: "string", default: "localhost" },
    dir: { type: "string", default: vercelConfig.outputDirectory },
  },
});
const output = join(import.meta.dir, "..", values.dir);
const functions = new Set(Object.keys(apiFunctions));

const isFile = (p: string): boolean => {
  const file = normalize(join(output, p));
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
    return void res.writeHead(400).end();
  }
  const { target, headers } = routeRequest(pathname, {
    isFile: (p) => isFile(p === pathname ? decoded : p),
    functions,
  });
  headers.forEach((v, k) => res.setHeader(k, v));
  if (target._tag === "Function") {
    const fn = apiFunctions[target.name];
    if (fn) {
      void serveVercelFunction(fn, req, res).catch(() =>
        res.writeHead(500).end(),
      );
      return;
    }
  }
  if (target._tag === "File") {
    const file = Bun.file(
      join(output, target.path === pathname ? decoded : target.path),
    );
    if (!res.hasHeader("Content-Type"))
      res.setHeader("Content-Type", file.type);
    if (!res.hasHeader("Cache-Control"))
      res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    void file.bytes().then((b) => res.end(b));
    return;
  }
  res
    .writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
    .end("The page could not be found");
}).listen(Number(values.port), values.host, () =>
  console.log(`Serving ${output} at http://${values.host}:${values.port}`),
);
