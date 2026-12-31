import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { createSeedIdentity } from "./helpers/identity";
import { isHydrated, shardRows } from "./helpers/linkyHooks";
import { saveContact } from "./helpers/expoAccounts";
import { savedContactId } from "./helpers/contacts";
import { openRoute } from "./helpers/routes";
import {
  npubToHex,
  publishProfileToRelay,
  queryRelay,
  sendDirectMessage,
  watchNostrInbox,
  waitForPrivateContacts,
} from "./helpers/relay";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";

test.use({ trace: "off", screenshot: "off", serviceWorkers: "block" });

test("web deletion reaches a closed device and a fresh seed restore despite relay history", async ({
  browser,
}) => {
  const account = await createSeedIdentity();
  const peer = await createSeedIdentity();
  const contexts: BrowserContext[] = [];
  let leaked = false;
  let pending = true;
  const restore = async (web = false) => {
    const context = await browser.newContext({
      viewport: MOBILE_VIEWPORT,
      serviceWorkers: "block",
    });
    contexts.push(context);
    const page = await context.newPage();
    await setBaseStorage(page);
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);
    page.on("request", (r) => {
      const data = r.url() + (r.postData() ?? "");
      if (
        data.includes(account.share) ||
        data.includes(encodeURIComponent(account.share))
      )
        leaked = true;
    });
    await page.route("**/auth/challenge", (route) =>
      route.fulfill({
        json: {
          ...route.request().postDataJSON(),
          challenge: "disposable",
          expiresAt: Date.now() + 60000,
        },
      }),
    );
    await page.route("**/api/v1/address", (route) =>
      route.fulfill(
        pending
          ? { status: 409, json: { error: true } }
          : { json: { ok: true } },
      ),
    );
    await page.route("**/unsubscribe-all", (route) =>
      route.fulfill({ json: { ok: true } }),
    );
    await page.goto(web ? "/restore?delete-account" : "/restore");
    const ready = watchNostrInbox(page, account.npub);
    await page.getByLabel("Recovery seed", { exact: true }).fill(account.share);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect.poll(() => isHydrated(page).catch(() => false)).toBe(true);
    return { page, ready };
  };
  const empty = async (page: Page) => {
    await expect(page.getByText("Account marked for deletion")).toBeVisible();
    await expect.poll(() => shardRows(page, "contacts", "contact")).toEqual([]);
    await expect.poll(() => shardRows(page, "messages", "message")).toEqual([]);
  };
  try {
    const ownEvents = (kind: number) =>
      queryRelay({ authors: [npubToHex(account.npub)], kinds: [kind] }, 5000);
    const hasSlots = async () =>
      (await ownEvents(34133)).some((event) =>
        event.tags.some(([tag]) => tag === "slot"),
      );
    await publishProfileToRelay(account.nsec, { name: "Garden Club" });
    const { page, ready } = await restore();
    await ready();
    await saveContact(page, peer.npub);
    await openRoute(page, "collaboration/cash");
    await page.getByRole("radio", { name: "I have cash" }).click();
    await expect.poll(hasSlots).toBe(true);
    await waitForPrivateContacts(account.nsec, [npubToHex(peer.npub)]);
    await sendDirectMessage(peer.nsec, account.npub, "Old message");
    await expect
      .poll(() => shardRows(page, "messages", "message"))
      .toHaveLength(1);
    const { page: web } = await restore(true);
    await savedContactId(web, peer.npub);
    await expect
      .poll(() => shardRows(web, "messages", "message"))
      .toHaveLength(1);
    await page.goto("about:blank");
    await expect(web.getByTestId("delete-confirm")).toBeDisabled();
    await web.getByRole("textbox").fill("DELETE");
    await web.getByTestId("delete-confirm").click();
    await expect(web.getByText(/Wait for open invoices/)).toBeVisible();
    await expect
      .poll(() => shardRows(web, "contacts", "contact"))
      .toHaveLength(1);
    pending = false;
    await web.getByTestId("delete-confirm").click();
    await expect(
      web.getByLabel("Recovery seed", { exact: true }),
    ).toBeVisible();
    expect(
      await web.evaluate(
        () => localStorage.getItem("linky.nostr_nsec") === null,
      ),
    ).toBe(true);
    await page.goto("/contacts");
    await empty(page);
    await empty((await restore()).page);
    expect((await ownEvents(0)).map((event) => event.content)).toEqual(["{}"]);
    expect(await hasSlots()).toBe(false);
    await waitForPrivateContacts(account.nsec, []);
    expect(leaked).toBe(false);
  } finally {
    for (const context of contexts) await context.close();
  }
});
