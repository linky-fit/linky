import { expect, test } from "@playwright/test";
import { newAccount, saveContact, visible } from "./helpers/expoAccounts";
import { unknownContactRows } from "./helpers/contacts";

test("one private group conversation reaches both peers and survives a reply and reload", async ({
  browser,
}) => {
  const accounts = await Promise.all(
    ["Anna", "Ben", "Carla"].map((name) => newAccount(browser, name)),
  );
  const [anna, ben, carla] = accounts;
  try {
    await saveContact(anna.page, ben.npub);
    await saveContact(anna.page, carla.npub);
    await Promise.all(
      accounts.map(async ({ page }) => {
        await page.getByRole("tab", { name: "Settings" }).click();
        const toggle = page.getByRole("switch", {
          name: "Group conversations",
        });
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await page.getByRole("tab", { name: "Contacts" }).click();
      }),
    );
    await visible(anna.page, "new-group").click();
    await visible(anna.page, "group-subject").fill("Weekend ride");
    for (const { npub } of [ben, carla])
      await visible(anna.page, `group-contact-${npub}`).click();
    await visible(anna.page, "group-start").click();
    await visible(anna.page, "group-input").fill("Meet by the river?");
    await visible(anna.page, "group-send").click();
    for (const { page } of [ben, carla]) {
      await expect(visible(page, "group-row")).toContainText("Weekend ride");
      await expect(unknownContactRows(page)).toHaveCount(0);
      await visible(page, "group-row").click();
      await expect(visible(page, "group-messages")).toContainText(
        "Meet by the river?",
      );
    }
    await visible(ben.page, "group-input").fill("At nine");
    await visible(ben.page, "group-send").click();
    for (const { page } of accounts)
      await expect(visible(page, "group-messages")).toContainText("At nine");
    await anna.page.reload();
    await expect(visible(anna.page, "group-messages")).toContainText("At nine");
  } finally {
    await Promise.all(accounts.map(({ context }) => context.close()));
  }
});
