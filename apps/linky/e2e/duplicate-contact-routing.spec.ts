/**
 * An npub saved as several contacts, one active and the others deleted, keeps
 * receiving into the active contact: a deleted duplicate never takes the
 * message and so never comes back as a second conversation.
 *
 * Needs the docker stack up — see playwright.config.ts.
 */
import { expect, test } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { contactRow } from "./helpers/contacts";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import {
  createRowId,
  isHydrated,
  shardIndexes,
  shardOwnerId,
  shardRows,
  upsertRow,
} from "./helpers/linkyHooks";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { sendDirectMessage, watchNostrInbox } from "./helpers/relay";
import { expectRoute, onExpoBuild } from "./helpers/routes";

test("a message from a duplicated npub lands on the active contact", async ({
  browser,
}) => {
  const [dave, hynek] = await Promise.all([
    createSeedIdentity(),
    createSeedIdentity(),
  ]);
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { ...MOBILE_VIEWPORT },
  });
  try {
    const page = await context.newPage();
    await setBaseStorage(page);
    await setSeedLoginStorage(page, dave);
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);
    const inboxReady = watchNostrInbox(page, dave.npub);
    await page.goto("/#contacts");
    await expect.poll(() => isHydrated(page), { timeout: 60_000 }).toBe(true);
    await inboxReady();

    const contactsIndex = Number((await shardIndexes(page)).contacts ?? 0);
    const contactsOwner = await shardOwnerId(page, "contacts", contactsIndex);
    // The deleted duplicate is written first, so it is the older row.
    const deletedId = await createRowId(page);
    await upsertRow(
      page,
      "contact",
      {
        id: deletedId,
        name: "Hynek",
        npub: hynek.npub,
        archivedAtSec: Math.floor(Date.now() / 1000) - 3600,
      },
      contactsOwner,
    );
    const activeId = await createRowId(page);
    await upsertRow(
      page,
      "contact",
      { id: activeId, name: "Hynek", npub: hynek.npub },
      contactsOwner,
    );
    await expect
      .poll(async () => (await shardRows(page, "contacts", "contact")).length)
      .toBe(2);

    await sendDirectMessage(hynek.nsec, dave.npub, "Yes 😀");

    const card = (id: string) =>
      contactRow(page, { id, npub: hynek.npub, name: "Hynek" });
    await expect(card(activeId)).toContainText("Yes 😀", { timeout: 30_000 });
    if (onExpoBuild()) {
      // The Expo rows carry no id: the one row named Hynek opens the active contact.
      await expect(card(activeId)).toHaveCount(1);
      await card(activeId).click();
      await expectRoute(page, `chat/${encodeURIComponent(activeId)}`);
    } else await expect(card(deletedId)).toHaveCount(0);
    const deleted = (await shardRows(page, "contacts", "contact")).find(
      (row) => row.id === deletedId,
    );
    expect(deleted?.archivedAtSec).toBeGreaterThan(0);
  } finally {
    await context.close();
  }
});
