import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const probeKey = "linky.test.spayd";
const probeValue = "dummy-value";
const script = `new Image().src='/__spayd-leak?value='+localStorage.getItem('${probeKey}');localStorage.setItem('${probeKey}','executed')`;
const data = `<script>${script}</script>`;

test.use({ serviceWorkers: "allow" });

test("SPAYD serves HTML only as an inert payment file", async ({ page }) => {
  const leakRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/__spayd-leak") {
      leakRequests.push(request.url());
    }
  });

  await page.route("**/spayd-host", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("/spayd-host");
  await page.evaluate(
    async ({ key, value }) => {
      localStorage.setItem(key, value);
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    },
    { key: probeKey, value: probeValue },
  );
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  const url = new URL("/platba.spayd", page.url());
  url.search = new URLSearchParams({
    data,
    type: "text/html",
    disposition: "inline",
    filename: "attack.html",
  }).toString();

  const responsePromise = page.waitForResponse(url.toString());
  const body = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return response.text();
  }, url.toString());
  const response = await responsePromise;
  expect(response.fromServiceWorker()).toBe(true);
  expect(response.status()).toBe(200);
  expect(response.headers()).toMatchObject({
    "content-type": "application/x-shortpaymentdescriptor; charset=utf-8",
    "content-disposition": 'inline; filename="platba.spayd"',
    "content-security-policy": "default-src 'none'; sandbox allow-downloads",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  expect(body).toBe(data);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    expect(page.goto(url.toString())).rejects.toThrow(/Download is starting/),
  ]);
  expect(download.suggestedFilename()).toBe("platba.spayd");
  const path = await download.path();
  if (!path) throw new Error("Missing SPAYD download");
  expect(await readFile(path, "utf8")).toBe(data);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), probeKey),
  ).toBe(probeValue);
  expect(leakRequests).toEqual([]);
});
