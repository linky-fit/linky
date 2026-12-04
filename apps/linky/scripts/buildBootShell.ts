import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Inlines the boot shell (src/platform/bootShell.web.ts) into the Expo web
 * export's index.html, so it runs before the app's deferred bundles and even
 * when they never load. Run after `expo export --platform web` and before
 * `build:sw`, whose precache list hashes the finished page.
 */
const root = join(import.meta.dir, "..");
const page = join(root, "dist", "index.html");
const marker = 'data-linky-boot-shell=""';

const built = await Bun.build({
  entrypoints: [join(root, "src", "platform", "bootShell.web.ts")],
  target: "browser",
  format: "iife",
  minify: true,
});
const [bundle] = built.outputs;
if (!built.success || bundle === undefined)
  throw new AggregateError(built.logs, "The boot shell did not build");

const html = await readFile(page, "utf8");
if (html.includes(marker)) throw new Error("index.html already has the shell");
if (html.split("</head>").length !== 2)
  throw new Error("Expected one </head> in index.html");
const script = (await bundle.text()).replaceAll("</script", "<\\/script");
await writeFile(
  page,
  html.replace("</head>", `<script ${marker}>${script}</script></head>`),
);
console.log(`index.html: boot shell inlined (${script.length} bytes)`);
