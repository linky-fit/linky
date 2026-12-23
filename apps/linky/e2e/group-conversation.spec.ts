import { expect, test } from "@playwright/test";
import { newAccount, saveContact, visible } from "./helpers/expoAccounts";
import { stubBlossom, testPng } from "./helpers/network";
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
    await visible(anna.page, "contact-add-button").click();
    await visible(anna.page, "new-group").click();
    await visible(anna.page, "group-subject").fill("Weekend ride");
    for (const { npub } of [ben, carla])
      await visible(anna.page, `group-contact-${npub}`).click();
    await visible(anna.page, "group-start").click();
    await visible(anna.page, "group-input").fill("Meet by the river?");
    await visible(anna.page, "group-send").click();
    const seen = (page: typeof anna.page) =>
      visible(page, "group-messages").getByRole("img", {
        name: "seen",
        exact: true,
      });
    const openActions = async (page: typeof anna.page, text: string) => {
      await visible(page, "chat-bubble")
        .filter({ hasText: text })
        .click({ button: "right" });
    };
    const choose = async (page: typeof anna.page, action: string) =>
      visible(page, "message-action").filter({ hasText: action }).click();
    for (const { page } of [ben, carla]) {
      await page.getByRole("tab", { name: "Contacts" }).click();
      await expect(visible(page, "group-row")).toContainText("Weekend ride");
      await expect(unknownContactRows(page)).toHaveCount(0);
      await expect(visible(page, "group-row")).toHaveAttribute(
        "data-unread",
        "true",
      );
      await expect(seen(anna.page)).toHaveCount(0);
      await visible(page, "group-row").click();
      await expect(visible(page, "group-messages")).toContainText(
        "Meet by the river?",
      );
    }
    await expect(seen(anna.page)).toBeVisible();
    await openActions(ben.page, "Meet by the river?");
    await choose(ben.page, "Reply");
    await visible(ben.page, "group-input").fill("At nine");
    await visible(ben.page, "group-send").click();
    for (const { page } of accounts) {
      await expect(
        visible(page, "chat-bubble").filter({ hasText: "At nine" }),
      ).toBeVisible();
    }
    await expect(seen(ben.page)).toBeVisible();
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
    await test.step("a rename reaches every participant", async () => {
      await visible(ben.page, "group-participants").click();
      await visible(ben.page, "group-rename-edit").click();
      await visible(ben.page, "group-name").fill("Sunday ride");
      await visible(ben.page, "group-rename").click();
      for (const { page } of accounts)
        await expect(visible(page, "group-renamed")).toContainText(
          "Sunday ride",
        );
      await ben.page.keyboard.press("Escape");
    });
    await ben.page.reload();
    await expect(visible(ben.page, "group-messages")).toContainText(
      "At nine thirty",
    );
    await expect(visible(ben.page, "message-reactions")).toContainText("👍");
    await expect(seen(ben.page)).toBeVisible();
    await visible(carla.page, "message-reactions")
      .getByRole("button", { name: "👍" })
      .click();
    await expect(visible(ben.page, "message-reactions")).toHaveCount(0);
    await openActions(ben.page, "At nine thirty");
    await choose(ben.page, "Delete");
    await expect(visible(anna.page, "group-messages")).not.toContainText(
      "At nine thirty",
    );
    await test.step("all participants decrypt the same group image", async () => {
      const blobs = new Map<string, Buffer>();
      for (const { page } of accounts) await stubBlossom(page, blobs);
      const chooser = anna.page.waitForEvent("filechooser");
      await anna.page
        .getByRole("button", { name: "Add image or PDF", exact: true })
        .click();
      await (
        await chooser
      ).setFiles({
        name: "ride.png",
        mimeType: "image/png",
        buffer: Buffer.from(await testPng(anna.page), "base64"),
      });
      await visible(anna.page, "group-send").click();
      for (const { page } of accounts) {
        const image = visible(page, "group-messages").locator(
          '[aria-label="Open image"] img',
        );
        await expect(image).toHaveJSProperty("naturalWidth", 64);
      }
      expect(blobs.size).toBe(1);
    });
  } finally {
    await Promise.all(accounts.map(({ context }) => context.close()));
  }
});
