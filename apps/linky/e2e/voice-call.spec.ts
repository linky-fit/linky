import { expect, test } from "@playwright/test";
import { newAccount, saveContact, visible } from "./helpers/expoAccounts";
import { openRoute } from "./helpers/routes";
import { savedContactRows } from "./helpers/contacts";

test("two contacts connect over WebRTC through live encrypted invitations even without TURN", async ({
  browser,
}) => {
  const [caller, callee] = await Promise.all([
    newAccount(browser, "Alex"),
    newAccount(browser, "Robin"),
  ]);
  try {
    for (const [owner, peer] of [
      [caller, callee],
      [callee, caller],
    ]) {
      const { page } = owner;
      await saveContact(page, peer.npub);
      await page.route("**/turn", (route) => route.fulfill({ status: 503 }));
      await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          const audio = new AudioContext();
          const tone = audio.createOscillator();
          const output = audio.createMediaStreamDestination();
          tone.connect(output);
          tone.start();
          return output.stream;
        };
      });
    }
    const feature = (page: typeof caller.page) =>
      page.getByRole("switch", { name: "Voice calls" });
    await openRoute(caller.page, "settings/experimental");
    await feature(caller.page).click();
    await caller.page.goBack();
    await savedContactRows(caller.page).first().click();
    await expect(visible(caller.page, "chat-edit-contact")).toBeVisible();
    await expect(visible(caller.page, "voice-call")).toBeHidden();
    await openRoute(callee.page, "settings/experimental");
    await feature(callee.page).click();
    const accept = callee.page.getByRole("switch", { name: "Accept calls" });
    await expect(accept).toBeChecked();
    await expect(visible(caller.page, "voice-call")).toBeVisible();
    await accept.click();
    await expect(visible(caller.page, "voice-call")).toBeHidden();
    await accept.click();
    await visible(caller.page, "voice-call").click();
    await visible(caller.page, "call-start").click();
    await visible(callee.page, "call-answer").click();
    for (const { page } of [caller, callee])
      await expect(visible(page, "call-mute")).toBeVisible();
    await visible(caller.page, "call-mute").click();
    await visible(caller.page, "call-minimize").click();
    await visible(caller.page, "call-return").waitFor();
    await caller.page.goBack();
    await expect(savedContactRows(caller.page).first()).toBeVisible();
    await visible(caller.page, "call-banner-mute").click();
    await visible(caller.page, "call-return").click();
    await expect(visible(caller.page, "call-mute")).toHaveText("Mute");
    await visible(caller.page, "call-mute").click();
    await expect(visible(caller.page, "call-mute")).toHaveText("Unmute");
    await visible(callee.page, "call-end").click();
    await expect(visible(caller.page, "voice-dialog")).toBeHidden();
    await feature(callee.page).click();
    await expect(visible(caller.page, "voice-call")).toBeHidden();
  } finally {
    await caller.context.close();
    await callee.context.close();
  }
});
