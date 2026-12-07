// Two Expo web accounts on the local stack: one saves the other by npub, and the
// other's profile edit reaches that contact over the Nostr relay.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "../helpers/appState";
import { watchAppErrors } from "../helpers/diagnostics";
import { sessionNpub } from "../helpers/expoAccounts";
import { stubFiatRates, stubThirdPartyAssets } from "../helpers/network";
import { expectRoute, gotoRoute } from "../helpers/routes";

const visible = (page: Page, testId: string) =>
  page.locator(`[data-testid=${testId}]:visible`);

const newAccount = async (browser: Browser) => {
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
  return { context, page, npub: await sessionNpub(page) };
};

test("a contact saved by npub follows its profile", async ({ browser }) => {
  const [alice, bob] = await Promise.all([
    newAccount(browser),
    newAccount(browser),
  ]);
  const errors = [
    watchAppErrors(alice.page, "alice"),
    watchAppErrors(bob.page, "bob"),
  ];
  try {
    await test.step("Alice names herself and Bob saves her by npub", async () => {
      await gotoRoute(alice.page, "profile/edit");
      await visible(alice.page, "profile-edit-name").fill("Alice Expo");
      await visible(alice.page, "profile-save").click();
      await expectRoute(alice.page, "profile");
      await expect(visible(alice.page, "profile-name")).toHaveText(
        "Alice Expo",
      );

      await gotoRoute(bob.page, "contacts");
      await visible(bob.page, "contact-add-button").click();
      await expectRoute(bob.page, "contact/new");
      await visible(bob.page, "contact-search-input").fill(alice.npub);
      await visible(bob.page, "contact-search-input").press("Enter");
      await visible(bob.page, "contact-candidate-save").click({
        timeout: 30_000,
      });
      await expectRoute(bob.page, "contacts");
      await expect(
        bob.page.getByRole("button", { name: "Alice Expo" }),
      ).toBeVisible({ timeout: 30_000 });
    });

    await test.step("Alice's next profile edit renames her in Bob's list", async () => {
      await gotoRoute(alice.page, "profile/edit");
      await visible(alice.page, "profile-edit-name").fill("Alice Renamed");
      await visible(alice.page, "profile-save").click();
      await expectRoute(alice.page, "profile");
      await expect(
        bob.page.getByRole("button", { name: "Alice Renamed" }),
      ).toBeVisible({ timeout: 30_000 });
    });

    for (const watcher of errors) watcher.assertClean();
  } finally {
    await Promise.all([alice.context.close(), bob.context.close()]);
  }
});
