import { expect, type Browser, type Page } from "@playwright/test";
import { MOBILE_VIEWPORT, readBalanceSat, setBaseStorage } from "./appState";
import { stubFiatRates, stubThirdPartyAssets } from "./network";
import { expectRoute, gotoRoute } from "./routes";

/** The visible element an Expo screen marks with `testID`. */
export const visible = (page: Page, testId: string) =>
  page.locator(`[data-testid=${testId}]:visible`);

/** The signed-in identity's npub, from the Expo build's e2e hooks, once the shell has read it. */
export const sessionNpub = async (page: Page): Promise<string> => {
  const read = () =>
    page.evaluate(() => {
      const hooks: unknown = Reflect.get(window, "__linkyE2E");
      const npub: unknown =
        typeof hooks === "object" && hooks !== null
          ? Reflect.get(hooks, "npub")
          : null;
      return typeof npub === "function" ? String(npub() ?? "") : "";
    });
  await expect.poll(read, { timeout: 30_000 }).toMatch(/^npub1/);
  return read();
};

/** A fresh Expo web account named `name`, in a context of its own; returns its npub. */
export const newAccount = async (browser: Browser, name: string) => {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: MOBILE_VIEWPORT,
  });
  const page = await context.newPage();
  await setBaseStorage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Create a profile" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm profile" }).click();
  await expectRoute(page, "wallet");
  await gotoRoute(page, "profile/edit");
  await visible(page, "profile-edit-name").fill(name);
  await visible(page, "profile-save").click();
  await expectRoute(page, "profile");
  return { context, page, npub: await sessionNpub(page) };
};

/** Saves `npub` from the contacts tab, reached through the UI so in-memory state survives. */
export const saveContact = async (page: Page, npub: string) => {
  await page.getByRole("tab", { name: "Contacts" }).click();
  await expectRoute(page, "contacts");
  await visible(page, "contact-add-button").click();
  await expectRoute(page, "contact/new");
  await visible(page, "contact-search-input").fill(npub);
  await visible(page, "contact-search-input").press("Enter");
  await visible(page, "contact-candidate-save").click({ timeout: 30_000 });
  await expectRoute(page, "contacts");
};

/** Types `sats` on the amount keypad. */
export const typeAmount = async (page: Page, sats: number) => {
  for (const digit of String(sats))
    await page.getByRole("button", { exact: true, name: digit }).click();
};

/** Tops the wallet up by `sats` from the local mint, whose FakeWallet pays the invoice on its own, and waits for the balance. */
export const topUpExpo = async (page: Page, sats: number) => {
  await page.goto("/");
  await expectRoute(page, "wallet");
  const before = await readBalanceSat(page);
  await visible(page, "wallet-receive").click();
  await expectRoute(page, "wallet/topup");
  await typeAmount(page, sats);
  const quoteCreated = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/mint/quote/bolt11",
    { timeout: 60_000 },
  );
  await visible(page, "topup-show-invoice").click();
  await expectRoute(page, "wallet/topup/invoice");
  await quoteCreated;
  await page.goto("/");
  await expect
    .poll(() => readBalanceSat(page), { timeout: 60_000 })
    .toBeGreaterThanOrEqual(before + sats);
};
