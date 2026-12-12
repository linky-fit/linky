import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  MOBILE_VIEWPORT,
  setBaseStorage,
} from "../../linky/e2e/helpers/appState";
import {
  createSeedIdentity,
  setSeedLoginStorage,
  type SeedIdentity,
} from "../../linky/e2e/helpers/identity";

const LOG_IN = { name: "Log in" };

const openLinky = async (
  ctx: BrowserContext,
  id: SeedIdentity,
  url: string,
): Promise<Page> => {
  const page = await ctx.newPage();
  await page.setViewportSize(MOBILE_VIEWPORT);
  await setBaseStorage(page);
  await setSeedLoginStorage(page, id);
  await page.goto(url);
  return page;
};
const hrefOf = async (page: Page, id: string): Promise<string> => {
  const href = await page.getByTestId(id).getAttribute("href");
  if (href === null) throw new Error(`${id} has no href`);
  return href;
};
const openDemo = async (ctx: BrowserContext): Promise<Page> => {
  const demo = await ctx.newPage();
  await demo.goto("/demo/auth/");
  return demo;
};

test("a same-device login returns to the demo after its tab went away, and survives a denial", async ({
  context,
}) => {
  const [id, demo] = [await createSeedIdentity(), await openDemo(context)];
  const [audience, openUrl] = [
    new URL(demo.url()).origin,
    await hrefOf(demo, "demo-auth-open-linky"),
  ];
  await demo.close();
  const denied = await openLinky(context, id, openUrl);
  await expect(
    denied
      .getByRole("dialog", { name: audience })
      .getByText("Verified", { exact: true }),
  ).toBeVisible();
  await denied.getByRole("button", { name: "Cancel" }).click();
  await expect(denied.getByTestId("demo-auth-denied")).toBeVisible();
  await denied.getByTestId("demo-auth-retry").click();
  const retryUrl = await hrefOf(denied, "demo-auth-open-linky");
  await denied.close();
  const approved = await openLinky(context, id, retryUrl);
  await approved.getByRole("button", LOG_IN).click();
  await expect(approved.getByTestId("demo-auth-npub")).toHaveText(id.npub);
});

test("a QR login approved in Linky reaches the demo tab, and a denial sends nothing", async ({
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const [id, demo] = [await createSeedIdentity(), await openDemo(context)];
  await demo.getByTestId("demo-auth-copy-link").click();
  const qr = await demo.evaluate(() => navigator.clipboard.readText());
  expect(qr).toContain("#linkauth?");
  expect(qr).not.toContain("cb=");
  const denied = await openLinky(context, id, qr);
  await denied.getByRole("button", { name: "Cancel" }).click();
  await expect(denied.getByRole("dialog")).toBeHidden();
  await expect(demo.getByTestId("demo-auth-qr")).toBeVisible();
  const approved = await openLinky(context, id, qr);
  await approved.getByRole("button", LOG_IN).click();
  await expect(demo.getByTestId("demo-auth-npub")).toHaveText(id.npub);
});

test("Linky refuses a login it cannot verify and offers no way to approve", async ({
  context,
}) => {
  const [id, demo] = [await createSeedIdentity(), await openDemo(context)];
  const [linkyOrigin, demoOrigin] = [
    new URL(await hrefOf(demo, "demo-auth-open-linky")).origin,
    new URL(demo.url()).origin,
  ];
  const linkTo = (origin: string, cb = "") =>
    `${linkyOrigin}/#linkauth?o=${encodeURIComponent(origin)}&n=${"A".repeat(43)}${cb && `&cb=${encodeURIComponent(cb)}`}`;
  for (const link of [
    linkTo(linkyOrigin),
    linkTo(demoOrigin, `${demoOrigin}/elsewhere/`),
  ]) {
    const linky = await openLinky(context, id, link);
    await expect(linky.getByRole("button", { name: "Close" })).toBeVisible();
    await expect(linky.getByRole("button", LOG_IN)).toHaveCount(0);
    await linky.close();
  }
});
