// The Expo web build's navigation: a new account moves through tabs and pushed
// screens on browser history without remounting the shell, an old #route link
// lands on its path, and logging out leads back in through a restore.
import { expect, test, type Page } from "@playwright/test";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import { NOSTR_SLIP39_SEED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { MOBILE_VIEWPORT, setBaseStorage } from "../helpers/appState";
import { watchAppErrors } from "../helpers/diagnostics";
import { sessionNpub } from "../helpers/expoAccounts";
import { createSeedIdentity } from "../helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "../helpers/network";
import { expectRoute, gotoRoute } from "../helpers/routes";

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

/** How often the signed-in shell mounted on this page load. */
const shellMounts = (page: Page) =>
  page.evaluate(() => {
    const hooks: unknown = Reflect.get(window, "__linkyE2E");
    const read: unknown =
      typeof hooks === "object" && hooks !== null
        ? Reflect.get(hooks, "shellMounts")
        : null;
    return typeof read === "function" ? Number(read()) : null;
  });

/** Stacked screens stay in the page, inert; only the top one is visible. */
const open = (page: Page, kind: string) =>
  page.locator(`[data-testid=open-${kind}]:visible`).click();
const topBarBack = (page: Page) =>
  page.locator("[data-testid=topbar-back]:visible").click();
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true }).click();
const title = (page: Page, name: string) =>
  expect(
    page.locator(`[role=heading][aria-label="${name}"]:visible`),
  ).toBeVisible();

test("navigation follows browser history without remounting the shell, and a restore signs back in", async ({
  page,
  baseURL,
}) => {
  const errors = watchAppErrors(page, "expo");
  const appOrigin = new URL(baseURL ?? "").origin;
  // What each request to the server that serves the app carries: its path, query and headers.
  const appRequests: Promise<string>[] = [];
  page.on("request", (request) => {
    const { origin, pathname, search } = new URL(request.url());
    if (origin !== appOrigin) return;
    appRequests.push(
      request
        .allHeaders()
        .catch(() => request.headers())
        .then((headers) =>
          [pathname + search, ...Object.entries(headers).flat()].join("\n"),
        ),
    );
  });
  await setBaseStorage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);

  await test.step("a new account opens on the wallet", async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "Create a profile" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Confirm profile" }).click();
    await expectRoute(page, "wallet");
    await title(page, "Wallet");
    expect(await shellMounts(page)).toBe(1);
  });

  await test.step("three pushed screens come back with the top bar and the browser", async () => {
    await tab(page, "Settings");
    await expectRoute(page, "settings");
    await open(page, "advanced");
    await open(page, "advancedInspector");
    await open(page, "advancedInspectorTimeline");
    await expectRoute(page, "advanced/inspector/timeline");
    await topBarBack(page);
    await expectRoute(page, "advanced/inspector");
    await page.goBack();
    await expectRoute(page, "advanced");
    await page.goForward();
    await expectRoute(page, "advanced/inspector");
    await page.goBack();
    await page.goBack();
    await expectRoute(page, "settings");
    await title(page, "Settings");
    expect(await shellMounts(page)).toBe(1);
  });

  await test.step("a tab switch replaces the tab's history entry", async () => {
    const entries = await page.evaluate(() => history.length);
    await tab(page, "Contacts");
    await expectRoute(page, "contacts");
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await page.locator("[data-testid=contact-add-button]:visible").click();
    await expectRoute(page, "contact/new");
    await page.goBack();
    await expectRoute(page, "contacts");
    await page.goForward();
    await expectRoute(page, "contact/new");
    await topBarBack(page);
    await expectRoute(page, "contacts");
    expect(await shellMounts(page)).toBe(1);
  });

  await test.step("a reload on a pushed screen lands on it, and back walks up", async () => {
    await gotoRoute(page, "advanced/inspector/timeline");
    await page.reload();
    await title(page, "Inspector");
    await topBarBack(page);
    await expectRoute(page, "advanced/inspector");
    await topBarBack(page);
    await expectRoute(page, "advanced");
    await topBarBack(page);
    await expectRoute(page, "settings");
  });

  await test.step("a wide window shows the rail instead of the tab bar", async () => {
    const rail = page.getByRole("navigation", { name: "Menu" });
    const tabBar = page.getByRole("tablist");
    await expect(tabBar).toBeVisible();
    await expect(rail).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(rail).toBeVisible();
    await expect(tabBar).toHaveCount(0);
    await rail.getByRole("button", { name: "Wallet" }).click();
    await expectRoute(page, "wallet");
    expect(await shellMounts(page)).toBe(1);
  });

  await test.step("a list-pane row clicked twice opens its screen once, and opens it again right after back", async () => {
    const rail = page.getByRole("navigation", { name: "Menu" });
    await rail.getByRole("button", { name: "Settings" }).click();
    await expectRoute(page, "settings");
    const row = page
      .getByTestId("section-list-pane")
      .getByTestId("open-settingsLanguage");
    await row.dblclick();
    await expectRoute(page, "settings/language");
    await page.goBack();
    await expectRoute(page, "settings");
    // Within the second a queued push is remembered.
    await row.click();
    await expectRoute(page, "settings/language");
    await topBarBack(page);
    await expectRoute(page, "settings");
    await row.click();
    await expectRoute(page, "settings/language");
    await page.goBack();
    await expectRoute(page, "settings");
    await rail.getByRole("button", { name: "Wallet" }).click();
    await expectRoute(page, "wallet");
  });

  await test.step("after a cold start on a deep link, a rail click takes the detail's place", async () => {
    const rail = page.getByRole("navigation", { name: "Menu" });
    await gotoRoute(page, "advanced/inspector");
    await title(page, "Inspector");
    const entries = await page.evaluate(() => history.length);
    await rail.getByRole("button", { name: "Collaboration" }).click();
    await expectRoute(page, "collaboration");
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await page.goBack();
    await expectRoute(page, "wallet");
    await page.setViewportSize(MOBILE_VIEWPORT);
    await expect(page.getByRole("tablist")).toBeVisible();
  });

  await test.step("a relay opens from its list by a digest of its URL, also after a reload", async () => {
    await gotoRoute(page, "nostr-relays");
    await page.locator("[data-testid=open-nostrRelay]:visible").first().click();
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toMatch(/^\/nostr-relay\/[0-9a-f]{16}$/);
    const path = new URL(page.url()).pathname;
    await page.reload();
    await title(page, "Nostr relay");
    expect(new URL(page.url()).pathname).toBe(path);
  });

  const npub = (await createSeedIdentity()).npub;
  // Its own mint: the app receives a linked token as typed text, which asks the token's mint.
  const token = buildCashuToken({ mint: "https://token-mint.invalid" });

  await test.step("an old #route link lands on its path; commands stay out of it", async () => {
    await page.goto("/#settings/language");
    await expectRoute(page, "settings/language");
    // The device holds no such mint, so its screen opens the list.
    await page.goto("/#advanced/mint/https%3A%2F%2Fmint.example%2Fcashu");
    await expectRoute(page, "advanced/mints");
    // A command's fragment goes to the app and leaves the address bar, never reaching the path.
    for (const command of [`add/${npub}`, token]) {
      await page.goto(`/#${command}`);
      await expect.poll(() => shellMounts(page)).toBe(1);
      const { hash, pathname, search } = new URL(page.url());
      expect(hash).toBe("");
      expect(pathname + search).not.toContain(npub);
      expect(pathname + search).not.toContain(token);
    }
  });

  await test.step("an unknown path says so and leads home; a link that came along is still handled", async () => {
    await page.goto("/no-such-screen");
    await expect(
      page.getByText("This page does not exist", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Open Linky", exact: true }).click();
    await expectRoute(page, "wallet");
    await page.goto(`/no-such-screen#${token}`);
    await expect(
      page.getByText("This page does not exist", { exact: true }),
    ).toHaveCount(0);
    await expect.poll(() => shellMounts(page)).toBe(1);
    const { hash, pathname, search } = new URL(page.url());
    expect(hash).toBe("");
    expect(pathname + search).not.toContain(token);
    await page.goto("/no-such-screen#settings/language");
    await expectRoute(page, "settings/language");
  });

  await test.step("logging out and restoring the seed signs the same identity back in", async () => {
    const signedInNpub = await sessionNpub(page);
    await gotoRoute(page, "settings");
    const seed = await page.evaluate(
      (key) => localStorage.getItem(key),
      NOSTR_SLIP39_SEED_STORAGE_KEY,
    );
    if (!seed) throw new Error("the account kept no recovery seed");
    await page.getByRole("button", { name: "Log out" }).click();
    await page
      .getByRole("button", { name: "I have a backup, log out" })
      .click();
    await page
      .getByRole("button", { name: "I already have a profile" })
      .click();
    const reloaded = page.waitForEvent("load");
    // A whole phrase in the first slot submits itself.
    await page.getByLabel("Word 1", { exact: true }).fill(seed);
    await reloaded;
    expect(await sessionNpub(page)).toBe(signedInNpub);
  });

  expect(
    (await Promise.all(appRequests)).filter(
      (sent) =>
        sent.includes(token) ||
        sent.includes(npub) ||
        sent.includes("mint.example"),
    ),
  ).toEqual([]);
  errors.assertClean();
});
