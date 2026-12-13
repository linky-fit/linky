import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const injectionPoint = "self.__WB_MANIFEST";

const expoPublicEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => k.startsWith("EXPO_PUBLIC_")),
);
const built = await Bun.build({
  entrypoints: [join(root, "sw.ts")],
  target: "browser",
  format: "iife",
  minify: true,
  define: {
    "process.env": JSON.stringify({ ...expoPublicEnv, NODE_ENV: "production" }),
  },
});
const [bundle] = built.outputs;
if (!built.success || !bundle)
  throw new AggregateError(built.logs, "The service worker did not build");

const source = await bundle.text();
if (source.split(injectionPoint).length !== 2)
  throw new Error(`Expected one ${injectionPoint} in the service worker`);

const manifest: { revision: string; url: string }[] = [];
for await (const url of new Bun.Glob(
  "**/*.{js,wasm,css,html,woff2,ttf,png,svg}",
).scan({
  cwd: dist,
  dot: true,
})) {
  if (url === "sw.js" || /^_expo\/static\/js\/web\/pdf-/.test(url)) continue;
  manifest.push({
    url,
    revision: createHash("md5")
      .update(await readFile(join(dist, url)))
      .digest("hex"),
  });
}
manifest.sort((a, b) => a.url.localeCompare(b.url));
await writeFile(
  join(dist, "sw.js"),
  source.replace(injectionPoint, JSON.stringify(manifest)),
);
console.log(`sw.js: ${manifest.length} precached files`);
