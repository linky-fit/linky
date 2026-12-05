// A profile link opened before onboarding survives creating the profile and the
// reload after it; the hook's branches are covered by useSharedProfileLink.test.tsx.
import { expect, test } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { watchAppErrors } from "./helpers/diagnostics";
import { visible } from "./helpers/expoAccounts";
import { createSeedIdentity } from "./helpers/identity";
import { shardRows } from "./helpers/linkyHooks";
import { expectRoute, onExpoBuild } from "./helpers/routes";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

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

  if (onExpoBuild()) {
    // The Expo app names the conversation by a salted path, so the saved row gives the id.
    await expect
      .poll(
        async () =>
          // Signed out until the reload after onboarding, the store has no rows to read yet.
          (await shardRows(page, "contacts", "contact").catch(() => [])).filter(
            (row) => row.npub === peer.npub,
          ).length,
        { timeout: 30_000 },
      )
      .toBe(1);
    const [contact] = (await shardRows(page, "contacts", "contact")).filter(
      (row) => row.npub === peer.npub,
    );
    await expectRoute(page, `chat/${String(contact?.id)}`);
    expect(new URL(page.url()).hash).toBe("");
    await expect(visible(page, "chat-input")).toHaveValue("Hi 👋");
    errors.assertClean();
    return;
  }

  await expect(page).toHaveURL(/#chat\/[^/]+$/, { timeout: 30_000 });
  await expect(page.locator('[data-guide="chat-input"]')).toHaveText("Hi 👋");
  const contactId = decodeURIComponent(
    new URL(page.url()).hash.slice("#chat/".length),
  );
  const contacts = await shardRows(page, "contacts", "contact");
  expect(
    contacts.filter((row) => row.npub === peer.npub).map((row) => row.id),
  ).toEqual([contactId]);
  errors.assertClean();
});
