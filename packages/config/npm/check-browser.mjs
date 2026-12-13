import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";

const pw = "../../../apps/linky/node_modules/@playwright/test/index.mjs";
const { chromium } = await import(new URL(pw, import.meta.url));
const bundle = await readFile(process.argv[2]);
const srv = createServer((req, res) => {
  const js = req.url === "/browser.js";
  res.setHeader("Content-Type", js ? "text/javascript" : "text/html");
  res.end(
    js ? bundle : '<body><script type="module" src="/browser.js"></script>',
  );
});
srv.listen(0, "127.0.0.1");
await once(srv, "listening");
const addr = srv.address();
if (!addr || typeof addr === "string") throw new Error("No browser test port");
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.on("pageerror", console.error);
  await page.goto(`http://127.0.0.1:${addr.port}`);
  await page.waitForFunction(() => document.body.textContent === "passed");
  console.log("Packed packages: Chromium consumer passed");
} finally {
  await browser?.close();
  srv.closeAllConnections();
  await new Promise((r) => srv.close(r));
}
