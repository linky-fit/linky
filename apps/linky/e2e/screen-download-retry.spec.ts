import { expect, test } from "@playwright/test";
import {
  expectSingleLoad,
  MOBILE_VIEWPORT,
  setBaseStorage,
} from "./helpers/appState";
import { contactRow } from "./helpers/contacts";
import { saveContact, visible } from "./helpers/expoAccounts";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { expectRoute } from "./helpers/routes";

// Without a service worker every screen comes from the network, as before the first install has cached them.
test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

test("a chat opened offline before its script was downloaded can be left and loads once online", async ({
  context,
  page,
}) => {
  await setBaseStorage(page);
  await setSeedLoginStorage(page, await createSeedIdentity());
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await page.goto("/");
  const { npub } = await createSeedIdentity();
  await saveContact(page, npub);
  const failed = page.getByText("This screen didn't load");
  const chat = page.getByText("No messages yet.");

  await context.setOffline(true);
  await contactRow(page, { npub }).click();
  await expect(failed).toBeVisible();
  await visible(page, "topbar-back").click();
  await expectRoute(page, "contacts");

  await contactRow(page, { npub }).click();
  await expect(failed).toBeVisible();
  await context.setOffline(false);
  await expect(chat).toBeVisible();
  await expect(failed).toBeHidden();
  await expectSingleLoad(page, "retry");
});
