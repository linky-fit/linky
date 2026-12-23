import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("the page downloads each font it uses once, from its preload", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => document.fonts.size > 0);
  const fonts = await page.evaluate(() => ({
    used: document.fonts.size,
    downloads: performance
      .getEntriesByType("resource")
      .filter((entry) => entry instanceof PerformanceResourceTiming)
      .filter(({ name }) => name.endsWith(".ttf"))
      .map(({ initiatorType }) => initiatorType),
  }));
  expect(fonts).toEqual({ used: 3, downloads: ["link", "link", "link"] });
});

test("the service worker reuses the scripts the first visit already downloaded", async ({
  context,
  page,
}) => {
  const installed = context.waitForEvent("serviceworker");
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);

  const pageScripts = await page.evaluate(() =>
    Array.from(document.scripts, ({ src }) => src)
      .filter(Boolean)
      .sort(),
  );
  expect(pageScripts.length).toBeGreaterThan(0);
  const workerDownloads = await (
    await installed
  ).evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => entry instanceof PerformanceResourceTiming)
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .map(({ name, transferSize, encodedBodySize }) => ({
        name,
        reused: encodedBodySize > 0 && transferSize < encodedBodySize,
      })),
  );
  expect(
    workerDownloads.filter(({ name }) => pageScripts.includes(name)),
  ).toEqual(pageScripts.map((name) => ({ name, reused: true })));
});
