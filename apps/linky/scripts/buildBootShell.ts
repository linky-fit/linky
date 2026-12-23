import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "acorn";
import { exportedBundles, finishIndexHtml } from "./indexHtml";

/**
 * Finishes the Expo web export's index.html (see indexHtml.ts): inlines the
 * browser check and the boot shell (src/platform/browserSupport.web.ts and
 * bootShell.web.ts), which run before the app's bundles and even when they
 * never load, preloads the fonts, and adds the Content-Security-Policy. Run after
 * `expo export --platform web` and before `build:sw`, whose precache list
 * hashes the finished page, through `bun run build:shell`, which loads the
 * .env files that export loads for production.
 */
const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const page = join(dist, "index.html");

const bundle = async (
  entry: string,
  define: Record<string, string> = {},
): Promise<string> => {
  const built = await Bun.build({
    entrypoints: [join(root, "src", "platform", entry)],
    target: "browser",
    // Wrapped below instead of by `iife`, whose arrow function the oldest browsers cannot parse.
    format: "esm",
    minify: true,
    define,
  });
  const [output] = built.outputs;
  if (!built.success || output === undefined)
    throw new AggregateError(built.logs, `${entry} did not build`);
  return `(function(){${await output.text()}})();`;
};

// Every browser the check lets through parses ES2024 (the regex `v` flag is the newest: Safari 17, Chrome 112, Firefox 116).
for await (const bundle of new Bun.Glob("_expo/static/js/web/*.js").scan(
  dist,
)) {
  const source = await readFile(join(dist, bundle), "utf8");
  try {
    parse(source, { ecmaVersion: 2024 });
  } catch (error) {
    throw new Error(`${bundle} needs syntax newer than ES2024`, {
      cause: error,
    });
  }
}

const html = await readFile(page, "utf8");
const browserCheck = await bundle("browserSupport.web.ts", {
  LINKY_BUNDLES: JSON.stringify(exportedBundles(html)),
});
// The check must run in browsers too old for anything newer.
parse(browserCheck, { ecmaVersion: 5 });
const bootShell = await bundle("bootShell.web.ts");
const fonts = (
  await Array.fromAsync(
    new Bun.Glob("assets/**/*.ttf").scan({ cwd: dist, dot: true }),
  )
).sort();
if (fonts.length === 0) throw new Error("The export has no fonts to preload");
await writeFile(
  page,
  finishIndexHtml(
    html,
    { browserCheck, bootShell },
    fonts.map((font) => `/${font}`),
    process.env.EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS === "1",
  ),
);
console.log(
  `index.html: browser check (${browserCheck.length} bytes) and boot shell (${bootShell.length} bytes) inlined, ${fonts.length} fonts preloaded`,
);
