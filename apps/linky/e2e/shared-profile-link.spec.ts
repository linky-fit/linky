// A profile link opened before onboarding survives creating the profile and the
// reload after it, and one opened in a running signed-in page is taken from the
// address bar; the hook's branches are covered by useSharedProfileLink.test.tsx.
import { expect, test, type Page } from "@playwright/test";
import {
  MOBILE_VIEWPORT,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import { watchAppErrors } from "./helpers/diagnostics";
import { visible } from "./helpers/expoAccounts";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { shardRows } from "./helpers/linkyHooks";
import { expectRoute, gotoRoute } from "./helpers/routes";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

/** The saved contact of `npub`, once the store holds exactly one. */
const savedContactId = async (page: Page, npub: string) => {
  await expect
    .poll(
      async () =>
        // The store cannot be read until the session opens it, after onboarding's reload for a new user.
        (await shardRows(page, "contacts", "contact").catch(() => [])).filter(
          (row) => row.npub === npub,
        ).length,
      { timeout: 30_000 },
    )
    .toBe(1);
  const [contact] = (await shardRows(page, "contacts", "contact")).filter(
    (row) => row.npub === npub,
  );
  return String(contact?.id);
};

test("a new user lands in the shared profile's conversation after creating a profile", async ({
  page,
}) => {
  const peer = await createSeedIdentity();
  const errors = watchAppErrors(page, "new user");
  await setBaseStorage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);

  await page.goto(`/#add/${peer.npub}`);
  await page.getByRole("button", { name: "Create a profile" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm profile" }).click();

  // The app names the conversation by a salted path, so the saved row gives the id.
  await expectRoute(page, `chat/${await savedContactId(page, peer.npub)}`);
  expect(new URL(page.url()).hash).toBe("");
  await expect(visible(page, "chat-input")).toHaveValue("Hi 👋");
  errors.assertClean();
});

test("a signed-in user lands in the conversation of a profile link opened in the running page", async ({
  page,
}) => {
  const me = await createSeedIdentity();
  const peer = await createSeedIdentity();
  const errors = watchAppErrors(page, "signed in");
  await setBaseStorage(page);
  await setSeedLoginStorage(page, me);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await gotoRoute(page, "wallet");
  await waitForNetworkReady(page);

  await page.evaluate((npub) => {
    window.location.hash = `#add/${npub}`;
  }, peer.npub);

  await expectRoute(page, `chat/${await savedContactId(page, peer.npub)}`);
  expect(new URL(page.url()).hash).toBe("");
  await expect(visible(page, "chat-input")).toHaveValue("Hi 👋");
  errors.assertClean();
});
