import { test, expect, type Page } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { savedContactId, unknownContactRows } from "./helpers/contacts";
import { visible } from "./helpers/expoAccounts";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { isHydrated } from "./helpers/linkyHooks";
import { stubFiatRates } from "./helpers/network";
import { watchAppErrors } from "./helpers/diagnostics";
import { sendDirectMessage, watchNostrInbox } from "./helpers/relay";
import { expectRoute, openRoute } from "./helpers/routes";
import { isNostrRelay } from "./helpers/stack";

test("an unknown sender's message reaches a device that has no Nostr relay, and moves when the sender is added", async ({
  browser,
}, testInfo) => {
  const identity = await createSeedIdentity();
  const unknownSender = await createSeedIdentity();
  const text = "Hello from an unknown sender";
  const open = async (label: string) => {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: MOBILE_VIEWPORT,
    });
    const page = await context.newPage();
    const errors = watchAppErrors(page, label);
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await stubFiatRates(page);
    return { context, errors, page };
  };
  const nostrDevice = await open("nostr");
  const evoluOnlyDevice = await open("evolu-only");
  // This device hears nothing from the Nostr relay; only Evolu can bring the message.
  await evoluOnlyDevice.context.routeWebSocket(isNostrRelay, () => {});
  const devices = [nostrDevice, evoluOnlyDevice];
  const unknownCard = (page: Page) => unknownContactRows(page);
  try {
    const inboxReady = watchNostrInbox(nostrDevice.page, identity.npub);
    await nostrDevice.page.goto("/#contacts");
    await inboxReady();
    await evoluOnlyDevice.page.goto("/#contacts");
    await expect.poll(() => isHydrated(evoluOnlyDevice.page)).toBe(true);

    await sendDirectMessage(unknownSender.nsec, identity.npub, text);

    await test.step("both devices list the unknown sender's chat", async () => {
      await expect(unknownCard(nostrDevice.page)).toHaveCount(1);
      await expect(unknownCard(evoluOnlyDevice.page)).toHaveCount(1, {
        timeout: 30_000,
      });
      await unknownCard(evoluOnlyDevice.page).click();
      await expect(
        evoluOnlyDevice.page
          .getByTestId("chat-bubble")
          .filter({ hasText: text }),
      ).toBeVisible();
    });

    await test.step("adding the sender moves the message onto the contact on both devices", async () => {
      await unknownCard(nostrDevice.page).click();
      // The contacts list below the chat has its own "Add contact" button.
      await visible(nostrDevice.page, "chat-unknown-add").click();
      // Adding opens the contact's chat once the contact is saved.
      await expectRoute(
        nostrDevice.page,
        `chat/${await savedContactId(nostrDevice.page, unknownSender.npub)}`,
      );
      await expect(
        nostrDevice.page.getByTestId("chat-bubble").filter({ hasText: text }),
      ).toBeVisible();
      await openRoute(evoluOnlyDevice.page, "contacts");
      await expect(unknownCard(evoluOnlyDevice.page)).toHaveCount(0, {
        timeout: 30_000,
      });
      await evoluOnlyDevice.page
        .locator("[data-testid^=contact-row-]:visible")
        .first()
        .click();
      await expect(
        evoluOnlyDevice.page
          .getByTestId("chat-bubble")
          .filter({ hasText: text }),
      ).toBeVisible();
      await testInfo.attach("moved chat on the Evolu-only device", {
        body: await evoluOnlyDevice.page.screenshot(),
        contentType: "image/png",
      });
    });
    for (const { errors } of devices) errors.assertClean();
  } finally {
    for (const { context } of devices) await context.close();
  }
});
