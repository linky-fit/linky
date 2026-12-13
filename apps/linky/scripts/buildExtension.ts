import { writeFile } from "node:fs/promises";

const [entry, outfile] = process.argv.slice(2);
if (!entry || !outfile)
  throw new Error("Usage: bun scripts/buildExtension.ts <entry> <outfile>");

const built = await Bun.build({
  entrypoints: [entry],
  target: "browser",
  format: "iife",
  minify: true,
  define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
});
const [bundle] = built.outputs;
if (!built.success || bundle === undefined)
  throw new AggregateError(built.logs, "The extension script did not build");
await writeFile(outfile, await bundle.text());
