import { expect, type Page } from "@playwright/test";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { saveContact } from "./expoAccounts";
import { shardRows } from "./linkyHooks";
import { openRoute } from "./routes";

/** The id of the saved, not deleted contact `npub`, once the contacts shard holds it. */
export const savedContactId = async (
  page: Page,
  npub: string,
): Promise<string> => {
  const read = async () =>
    (await shardRows(page, "contacts", "contact"))
      .filter((row) => row.npub === npub && !Number(row.archivedAtSec ?? 0))
      .map((row) => String(row.id));
  await expect.poll(read).toHaveLength(1);
  const [id] = await read();
  return id ?? "";
};

/** Saves `npub` from the contacts tab, then opens the contact's chat in the running app; returns the contact's id. */
export const addContactByNpub = async (
  page: Page,
  npub: string,
): Promise<string> => {
  await openRoute(page, "contacts");
  await saveContact(page, npub);
  const id = await savedContactId(page, npub);
  await openRoute(page, `chat/${encodeURIComponent(id)}`);
  return id;
};

/** A contact's row in the contacts list, by what it shows: its name or else its short npub. */
export const contactRow = (
  page: Page,
  contact: { readonly npub: string; readonly name?: string },
) =>
  page
    .locator("[data-testid^=contact-row-]:visible")
    .filter({ hasText: contact.name ?? formatShortNpub(contact.npub) });

/**
 * Wait until this contact's NIP-38 status has arrived through the linkstr
 * profile watch and landed in the cache, so the next step can rely on it.
 */
export const waitForContactStatusFetched = async (
  page: Page,
  npub: string,
): Promise<void> => {
  await expect
    .poll(
      () =>
        page.evaluate(
          (key) => localStorage.getItem(key),
          `linky_nostr_status_v2:${npub}`,
        ),
      { timeout: 60_000 },
    )
    .not.toBeNull();
};

/** The saved contacts' rows in the contacts list. */
export const savedContactRows = (page: Page) =>
  page.locator("[data-testid=contact-row-saved]:visible");

/** The rows of unknown senders in the contacts list. */
export const unknownContactRows = (page: Page) =>
  page.locator("[data-testid=contact-row-unknown]:visible");
