import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";

/**
 * Bundles the service worker into the Expo web export as `/sw.js`, the Vite
 * build's URL, and injects the precache list of the exported files the way
 * workbox's injectManifest does. Run after `expo export --platform web`,
 * through `bun run build:sw`, which loads the .env files that export loads
 * for production, so the worker inlines the app's EXPO_PUBLIC_* values.
 */
const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const injectionPoint = "self.__WB_MANIFEST";

// The Vite build's globs plus Metro's fonts and images; pdf.js loads on demand, as in the Vite build.
const precached = new Bun.Glob("**/*.{js,wasm,css,html,woff2,ttf,png,svg}");
const loadedOnDemand = /^_expo\/static\/js\/web\/pdf-/;

// Signing in reloads the page, often while a first visit still downloads: the onboarding screens come first, then what opens the database.
const downloadedFirst = [
  ...(await readdir(join(root, "app/(onboarding)")))
    .map((file) => parse(file).name)
    .sort(),
  "Db",
  "Shared",
  "sqlite3",
];

const downloadRank = (url: string) => {
  const nameWithoutHash = parse(url).name.replace(/[-.][0-9a-f]{32}$/, "");
  const rank = downloadedFirst.indexOf(nameWithoutHash);
  return rank === -1 ? downloadedFirst.length : rank;
};

const precacheManifest = async () => {
  const entries: { revision: string; url: string }[] = [];
  for await (const url of precached.scan({ cwd: dist, dot: true })) {
    if (url === "sw.js" || loadedOnDemand.test(url)) continue;
    const content = await readFile(join(dist, url));
    const revision = createHash("md5").update(content).digest("hex");
    entries.push({ revision, url });
  }
  const ranks = new Set(entries.map(({ url }) => downloadRank(url)));
  const missing = downloadedFirst.filter((_name, rank) => !ranks.has(rank));
  if (missing.length > 0)
    throw new Error(`The export has no file for ${missing.join(", ")}`);
  return entries.sort(
    (a, b) =>
      downloadRank(a.url) - downloadRank(b.url) || a.url.localeCompare(b.url),
  );
};

const expoPublicEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) =>
    name.startsWith("EXPO_PUBLIC_"),
  ),
);

const built = await Bun.build({
  entrypoints: [join(root, "sw.ts")],
  target: "browser",
  format: "iife",
  minify: true,
  // NODE_ENV on its own too, or Bun keeps Workbox's development checks and logging.
  // The whole object, so a variable the build lacks reads as undefined instead of throwing on `process`.
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    "process.env": JSON.stringify({
      ...expoPublicEnv,
      NODE_ENV: "production",
    }),
  },
});
const [bundle] = built.outputs;
if (!built.success || bundle === undefined)
  throw new AggregateError(built.logs, "The service worker did not build");

const source = await bundle.text();
if (source.split(injectionPoint).length !== 2)
  throw new Error(`Expected one ${injectionPoint} in the service worker`);
const manifest = await precacheManifest();
await writeFile(
  join(dist, "sw.js"),
  source.replace(injectionPoint, JSON.stringify(manifest)),
);
console.log(`sw.js: ${manifest.length} precached files`);
