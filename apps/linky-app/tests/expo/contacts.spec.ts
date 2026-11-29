// Two Expo web accounts on the local stack: one saves the other by npub, the
// other's profile edit reaches that contact over the Nostr relay, and the
// contact is blocked into the block list, unblocked, deleted and restored.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "../helpers/appState";
import { watchAppErrors } from "../helpers/diagnostics";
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
  await gotoRoute(page, "settings");
  const npub = (await visible(page, "session-npub").textContent()) ?? "";
  expect(npub).toMatch(/^npub1/);
  return { context, page, npub };
};

test("a contact saved by npub follows its profile, and blocking, unblocking and deleting it come back", async ({
  browser,
}) => {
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

    await test.step("Bob blocks Alice, finds her in the block list and unblocks her", async () => {
      await bob.page.getByRole("button", { name: "Alice Renamed" }).click();
      await visible(bob.page, "open-contact").click();
      await visible(bob.page, "contact-edit").click();
      await visible(bob.page, "contact-block").click();
      await expectRoute(bob.page, "contacts");
      await expect(bob.page.getByText("No contacts yet.")).toBeVisible();

      await visible(bob.page, "open-menu").click();
      await expectRoute(bob.page, "settings");
      await visible(bob.page, "settings-blocked").click();
      await expectRoute(bob.page, "settings/blocked");
      const unblock = bob.page.getByRole("button", { name: "Unblock" });
      await expect(unblock).toBeVisible();
      await unblock.click();
      await expect(
        bob.page.getByText("You haven't blocked anyone."),
      ).toBeVisible();
    });

    await test.step("searching her npub restores the deleted contact, and a delete is undone from its toast", async () => {
      await gotoRoute(bob.page, "contacts");
      await visible(bob.page, "contacts-search-toggle").click();
      await visible(bob.page, "contacts-search").fill(alice.npub);
      await visible(bob.page, "contact-candidate-open").click({
        timeout: 30_000,
      });
      const row = bob.page.getByRole("button", { name: "Alice Renamed" });
      await expect(row).toBeVisible();

      await row.click();
      await visible(bob.page, "open-contact").click();
      await visible(bob.page, "contact-edit").click();
      await visible(bob.page, "contact-delete").click();
      await expectRoute(bob.page, "contacts");
      await bob.page.getByRole("button", { name: "Undo" }).click();
      await expect(row).toBeVisible();
    });
    for (const watcher of errors) watcher.assertClean();
  } finally {
    await Promise.all([alice.context.close(), bob.context.close()]);
  }
});
