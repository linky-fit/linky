import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const [outfile] = process.argv.slice(2);
if (!outfile)
  throw new Error("Usage: bun scripts/buildNotificationService.ts <outfile>");

const built = await Bun.build({
  entrypoints: [
    join(import.meta.dir, "../src/push/notificationService/entry.ts"),
  ],
  target: "browser",
  format: "iife",
  minify: true,
  define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
});
const [bundle] = built.outputs;
if (!built.success || !bundle)
  throw new AggregateError(
    built.logs,
    "The notification service script did not build",
  );
await writeFile(outfile, await bundle.text());
