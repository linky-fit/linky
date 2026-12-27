import { expect, test } from "@playwright/test";
import { MOBILE_VIEWPORT } from "./helpers/appState";

test.use({ serviceWorkers: "allow", viewport: MOBILE_VIEWPORT });

test("remote pictures survive a restart and hosts without CORS still display", async ({
  context,
  page,
}) => {
  const avatar = "https://images.example/avatar";
  const requests: string[] = [];
  await context.route("https://images.example/**", (route) => {
    const url = route.request().url();
    requests.push(url);
    return route.fulfill({
      contentType: "image/svg+xml",
      headers: url === avatar ? { "Access-Control-Allow-Origin": "*" } : {},
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle r="5"/></svg>',
    });
  });
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const load = (url: string) =>
    page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image.naturalWidth;
    }, url);
  expect(await load(avatar)).toBe(12);
  await expect
    .poll(() =>
      page.evaluate(async (url) => !!(await caches.match(url)), avatar),
    )
    .toBe(true);
  expect(await load(avatar + "-legacy")).toBe(12);
  await page.reload();
  expect(await load(avatar)).toBe(12);
  expect(requests.filter((url) => url === avatar)).toHaveLength(1);
});
