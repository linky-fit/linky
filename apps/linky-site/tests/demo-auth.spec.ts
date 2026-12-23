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

const DEMO_PATH = "/demo/auth/";
const LOG_IN = { name: "Log in" };

/** A fresh Linky tab with the identity signed in, opened straight on `url`. */
const openLinky = async (
  context: BrowserContext,
  identity: SeedIdentity,
  url: string,
): Promise<Page> => {
  const page = await context.newPage();
  await page.setViewportSize(MOBILE_VIEWPORT);
  await setBaseStorage(page);
  await setSeedLoginStorage(page, identity);
  await page.goto(url);
  return page;
};

const hrefOf = async (page: Page, testId: string): Promise<string> => {
  const href = await page.getByTestId(testId).getAttribute("href");
  if (href === null) throw new Error(`${testId} has no href`);
  return href;
};

const openDemo = async (context: BrowserContext): Promise<Page> => {
  const demo = await context.newPage();
  await demo.goto(DEMO_PATH);
  return demo;
};

test("a same-device login returns to the demo after its tab went away, and survives a denial", async ({
  context,
}) => {
  const identity = await createSeedIdentity();
  const demo = await openDemo(context);
  const audience = new URL(demo.url()).origin;
  const openUrl = await hrefOf(demo, "demo-auth-open-linky");
  await demo.close();

  const denied = await openLinky(context, identity, openUrl);
  const dialog = denied.getByRole("dialog", { name: audience });
  await expect(dialog.getByText("Verified", { exact: true })).toBeVisible();
  await denied.getByRole("button", { name: "Cancel" }).click();
  await expect(denied.getByTestId("demo-auth-denied")).toBeVisible();

  await denied.getByTestId("demo-auth-retry").click();
  const retryUrl = await hrefOf(denied, "demo-auth-open-linky");
  await denied.close();
  const approved = await openLinky(context, identity, retryUrl);
  await approved.getByRole("button", LOG_IN).click();
  await expect(approved.getByTestId("demo-auth-npub")).toHaveText(
    identity.npub,
  );
});

test("a QR login approved in Linky reaches the demo tab, and a denial sends nothing", async ({
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const identity = await createSeedIdentity();
  const demo = await openDemo(context);
  await demo.getByTestId("demo-auth-copy-link").click();
  const qrLink = await demo.evaluate(() => navigator.clipboard.readText());
  expect(qrLink).toContain("#linkauth?");
  expect(qrLink).not.toContain("cb=");

  const denied = await openLinky(context, identity, qrLink);
  await denied.getByRole("button", { name: "Cancel" }).click();
  await expect(denied.getByRole("dialog")).toBeHidden();
  await expect(demo.getByTestId("demo-auth-qr")).toBeVisible();

  const approved = await openLinky(context, identity, qrLink);
  await approved.getByRole("button", LOG_IN).click();
  await expect(demo.getByTestId("demo-auth-npub")).toHaveText(identity.npub);
});
