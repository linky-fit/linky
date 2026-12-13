import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "acorn";
import { exportedBundles, finishIndexHtml } from "./indexHtml";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const page = join(dist, "index.html");

const bundle = async (entry: string, define: Record<string, string> = {}) => {
  const built = await Bun.build({
    entrypoints: [join(root, "src", "platform", entry)],
    target: "browser",
    format: "esm", // Wrapped below so oldest browsers don't choke on arrow iife.
    minify: true,
    define,
  });
  const [out] = built.outputs;
  if (!built.success || !out)
    throw new AggregateError(built.logs, `${entry} did not build`);
  return `(function(){${await out.text()}})();`;
};

for await (const b of new Bun.Glob("_expo/static/js/web/*.js").scan(dist)) {
  try {
    parse(await readFile(join(dist, b), "utf8"), { ecmaVersion: 2024 });
  } catch (cause) {
    throw new Error(`${b} needs syntax newer than ES2024`, { cause });
  }
}

const html = await readFile(page, "utf8");
const browserCheck = await bundle("browserSupport.web.ts", {
  LINKY_BUNDLES: JSON.stringify(exportedBundles(html)),
});
parse(browserCheck, { ecmaVersion: 5 });
const bootShell = await bundle("bootShell.web.ts");
await writeFile(
  page,
  finishIndexHtml(
    html,
    { browserCheck, bootShell },
    process.env.EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS === "1",
  ),
);
console.log(
  `index.html: browser check (${browserCheck.length} bytes) and boot shell (${bootShell.length} bytes) inlined`,
);
