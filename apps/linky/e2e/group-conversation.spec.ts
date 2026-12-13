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
    await anna.page.getByRole("tab", { name: "Settings" }).click();
    await visible(anna.page, "open-settingsExperimental").click();
    const toggle = anna.page.getByRole("switch", {
      name: "Create group conversations",
    });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await visible(anna.page, "topbar-back").click();
    await anna.page.waitForURL("**/settings");
    await anna.page.getByRole("tab", { name: "Contacts" }).click();
    await visible(anna.page, "new-group").click();
    await visible(anna.page, "group-subject").fill("Weekend ride");
    for (const { npub } of [ben, carla])
      await visible(anna.page, `group-contact-${npub}`).click();
    await visible(anna.page, "group-start").click();
    await visible(anna.page, "group-input").fill("Meet by the river?");
    await visible(anna.page, "group-send").click();
    for (const { page } of [ben, carla]) {
      await page.getByRole("tab", { name: "Contacts" }).click();
      await expect(visible(page, "group-row")).toContainText("Weekend ride");
      await expect(visible(page, "new-group")).toHaveCount(0);
      await expect(unknownContactRows(page)).toHaveCount(0);
      await expect(visible(page, "group-unread")).toBeVisible();
      await visible(page, "group-row").click();
      await expect(visible(page, "group-messages")).toContainText(
        "Meet by the river?",
      );
    }
    await visible(ben.page, "topbar-back").click();
    await expect(visible(ben.page, "group-row")).toBeVisible();
    await expect(visible(ben.page, "group-unread")).toHaveCount(0);
    await visible(ben.page, "group-row").click();
    const openActions = async (page: typeof anna.page, text: string) => {
      await visible(page, "chat-bubble")
        .filter({ hasText: text })
        .click({ button: "right" });
    };
    const choose = async (page: typeof anna.page, action: string) =>
      visible(page, "message-action").filter({ hasText: action }).click();
    await openActions(ben.page, "Meet by the river?");
    await expect(
      visible(ben.page, "message-action").filter({ hasText: "Edit" }),
    ).toHaveCount(0);
    await choose(ben.page, "Reply");
    await visible(ben.page, "group-input").fill("At nine");
    await visible(ben.page, "group-send").click();
    for (const { page } of accounts)
      await expect(visible(page, "group-messages")).toContainText("At nine");
    await openActions(carla.page, "At nine");
    await carla.page.getByRole("button", { name: "👍", exact: true }).click();
    await expect(visible(ben.page, "message-reactions")).toContainText("👍");
    await openActions(ben.page, "At nine");
    await choose(ben.page, "Edit");
    await expect(visible(ben.page, "group-input")).toHaveValue("At nine");
    await visible(ben.page, "group-input").fill("At nine thirty");
    await visible(ben.page, "group-send").click();
    for (const { page } of accounts) {
      await expect(
        visible(page, "chat-bubble").filter({ hasText: "At nine thirty" }),
      ).toHaveCount(1);
      await expect(visible(page, "chat-reply-quote")).toContainText(
        "Meet by the river?",
      );
      await expect(visible(page, "message-reactions")).toContainText("👍");
    }
    await ben.page.reload();
    await expect(visible(ben.page, "group-messages")).toContainText(
      "At nine thirty",
    );
    await expect(visible(ben.page, "message-reactions")).toContainText("👍");
    await visible(carla.page, "message-reactions")
      .getByRole("button", { name: "👍" })
      .click();
    await expect(visible(ben.page, "message-reactions")).toHaveCount(0);
    await openActions(ben.page, "At nine thirty");
    await choose(ben.page, "Delete");
    await expect(visible(anna.page, "group-messages")).not.toContainText(
      "At nine thirty",
    );
  } finally {
    await Promise.all(accounts.map(({ context }) => context.close()));
  }
});
