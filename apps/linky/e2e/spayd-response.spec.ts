import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as h from "./helpers";

const probeKey = "linky.test.spayd";
const probeVal = "dummy-value";
const data = `<script>new Image().src='/__spayd-leak?value='+localStorage.getItem('${probeKey}');localStorage.setItem('${probeKey}','executed')</script>`;
test.use({ serviceWorkers: "allow" });

test("SPAYD serves HTML only as an inert payment file", async ({ page: p }) => {
  const leaks: string[] = [];
  p.on("request", (r) => {
    if (new URL(r.url()).pathname === "/__spayd-leak") leaks.push(r.url());
  });
  await p.route("**/spayd-host", (rt) =>
    rt.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await p.goto("/spayd-host");
  await p.evaluate(
    async ({ k, v }) => {
      localStorage.setItem(k, v);
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    },
    { k: probeKey, v: probeVal },
  );
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const url = new URL("/platba.spayd", p.url());
  url.search = new URLSearchParams({
    data,
    type: "text/html",
    disposition: "inline",
    filename: "attack.html",
  }).toString();
  const resP = p.waitForResponse(url.toString());
  const body = await p.evaluate(
    async (u) => (await fetch(u)).text(),
    url.toString(),
  );
  const res = await resP;
  expect(res.fromServiceWorker()).toBe(true);
  expect(res.status()).toBe(200);
  expect(res.headers()).toMatchObject({
    "content-type": "application/x-shortpaymentdescriptor; charset=utf-8",
    "content-disposition": 'inline; filename="platba.spayd"',
    "content-security-policy": "default-src 'none'; sandbox allow-downloads",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  expect(body).toBe(data);
  const [dl] = await Promise.all([
    p.waitForEvent("download"),
    expect(p.goto(url.toString())).rejects.toThrow(/Download is starting/),
  ]);
  expect(dl.suggestedFilename()).toBe("platba.spayd");
  expect(await readFile((await dl.path())!, "utf8")).toBe(data);
  expect(await h.ls(p, probeKey)).toBe(probeVal);
  expect(leaks).toEqual([]);
});
