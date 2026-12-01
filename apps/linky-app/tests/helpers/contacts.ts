import { expect, type Page } from "@playwright/test";
import { UNKNOWN_CONTACT_ID_PREFIX } from "@linky-fit/linky-core/utils/constants";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { saveContact } from "./expoAccounts";
import { shardRows } from "./linkyHooks";
import { onExpoBuild, openRoute } from "./routes";

/**
 * Add a contact by npub and return its local contact id.
 *
 * addNewContactFromSearchResult navigates to #contacts (useContactEditor.ts),
 * not into a chat, so the id has to be read after opening the card.
 * The search does a Nostr metadata lookup, hence the generous timeout.
 */
export const addContactByNpub = async (
  page: Page,
  npub: string,
): Promise<string> => {
  if (onExpoBuild()) return addExpoContact(page, npub);
  await page.goto("/#contacts");
  const addButton = page.locator("[data-guide='contact-add-button']").first();
  await expect(addButton).toBeVisible();
  // An unknown sender's card turns into the saved contact, so only saved cards count.
  const cards = page.locator(
    `[data-guide='contact-card']:not([data-guide-contact-id^='${UNKNOWN_CONTACT_ID_PREFIX}'])`,
  );
  const previousCount = await cards.count();
  await addButton.click();
  await page.waitForURL(/#contact\/new$/, { timeout: 20_000 });

  const searchInput = page.locator("[data-guide='contact-search-input']");
  await expect(searchInput).toBeVisible();
  await searchInput.fill(npub);
  await searchInput.press("Enter");

  await page.getByRole("button", { exact: true, name: "Add" }).click({
    timeout: 30_000,
  });
  await page.waitForURL(/#(?:contacts)?$/, { timeout: 20_000 });

  await expect(cards).toHaveCount(previousCount + 1, { timeout: 20_000 });
  await cards.first().click();
  await page.waitForURL(/#chat\/[^/]+$/, { timeout: 20_000 });

  const match = new URL(page.url()).hash.match(/^#chat\/([^/]+)$/);
  if (!match?.[1]) {
    throw new Error(`Could not parse contact id from ${page.url()}`);
  }
  return decodeURIComponent(match[1]);
};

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

/** The Expo build's `addContactByNpub`: saves from the contacts tab, then opens the contact's chat in the running app. */
const addExpoContact = async (page: Page, npub: string): Promise<string> => {
  await openRoute(page, "contacts");
  await saveContact(page, npub);
  const id = await savedContactId(page, npub);
  await openRoute(page, `chat/${encodeURIComponent(id)}`);
  return id;
};

/**
 * A contact's row in the contacts list: by its id on the Vite app, and on the
 * Expo app, whose rows carry no id, by what it shows, its name or else its
 * short npub.
 */
export const contactRow = (
  page: Page,
  contact: {
    readonly id: string;
    readonly npub: string;
    readonly name?: string;
  },
) =>
  onExpoBuild()
    ? page
        .locator("[data-testid^=contact-row-]:visible")
        .filter({ hasText: contact.name ?? formatShortNpub(contact.npub) })
    : page.locator(
        `[data-guide='contact-card'][data-guide-contact-id='${contact.id}']`,
      );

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

/** Saves `npub` as a contact through the contacts tab of either app. */
export const saveContactByNpub = async (
  page: Page,
  npub: string,
): Promise<void> => {
  if (onExpoBuild()) await saveContact(page, npub);
  else await addContactByNpub(page, npub);
};

/** The saved contacts' rows in the contacts list of either app. */
export const savedContactRows = (page: Page) =>
  page.locator(
    `[data-guide='contact-card']:not([data-guide-contact-id^='${UNKNOWN_CONTACT_ID_PREFIX}']), [data-testid=contact-row-saved]:visible`,
  );

/** The rows of unknown senders in the contacts list of either app. */
export const unknownContactRows = (page: Page) =>
  page.locator(
    `[data-guide='contact-card'][data-guide-contact-id^='${UNKNOWN_CONTACT_ID_PREFIX}'], [data-testid=contact-row-unknown]:visible`,
  );
