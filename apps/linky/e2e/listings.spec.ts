/**
 * Listings — real app instances that saved each other.
 *
 * A adds a listing with a description and a photo and says they offer cash;
 * both reach B through A's kind 34133 event on the relay, decrypted through
 * B's key slot, and B's detail page shows the description and decrypts the
 * photo from the stubbed Blossom server. B's own page stays empty until then,
 * which proves the content came from the relay. B replies to the listing in
 * A's chat; A gets the copy, description included, as their own listing and
 * opens it from the message, and back returns to the chat. A network listing
 * travels one hop further: B passes it on in their own event, and C, who knows
 * only B, sees it listed through B, sees A on its detail and can write to A
 * without adding them.
 *
 * Both builds run it; the Expo build skips the photo until it can pick and
 * upload one.
 *
 * Needs the docker stack up — see playwright.config.ts.
 */
import { createHash } from "node:crypto";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import {
  expectSingleLoad,
  MOBILE_VIEWPORT,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import {
  saveContactByNpub,
  savedContactRows,
  unknownContactRows,
} from "./helpers/contacts";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import {
  createSeedIdentity,
  setSeedLoginStorage,
  type SeedIdentity,
} from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { expectRoute, gotoRoute, onExpoBuild, routeOf } from "./helpers/routes";

interface Account {
  context: BrowserContext;
  errors: ReturnType<typeof watchAppErrors>;
  identity: SeedIdentity;
  label: string;
  page: Page;
}

/** A `SaltedId`, which names every dynamic segment of an Expo path. */
const SALTED = "[0-9a-f]{16}";

/** The Expo build picks and uploads photos with the capabilities stage; until then its listings go without one. */
const uploadsPhotos = () => !onExpoBuild();

/** The field a chat message is typed into, in either app. */
const chatInput = (page: Page) =>
  page.locator('[data-guide="chat-input"], [data-testid="chat-input"]:visible');

/** Sends the message being written, in either app. */
const sendButton = (page: Page) =>
  page.getByRole("button", { name: "Send", exact: true });

/** Encrypted uploads by url, served back to either browser. */
const blobs = new Map<string, Buffer>();

const stubBlossom = (page: Page) =>
  page.route("https://blossom.primal.net/**", async (route) => {
    const request = route.request();
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (request.method() === "PUT") {
      const body = request.postDataBuffer();
      if (!body) throw new Error("Empty upload");
      const sha256 = createHash("sha256").update(body).digest("hex");
      const url = `https://blossom.primal.net/${sha256}`;
      blobs.set(url, body);
      await route.fulfill({ headers, json: { url, sha256 } });
      return;
    }
    const body = blobs.get(request.url());
    if (!body) return route.fallback();
    await route.fulfill({ headers, body, contentType: "text/plain" });
  });

/** Picks a small generated PNG as the listing's photo and waits for its preview. */
const addPhoto = async (page: Page) => {
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas context");
    context.fillStyle = "#e0a030";
    context.fillRect(0, 0, 64, 48);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByTestId("listing-image-add").click();
  await (
    await fileChooser
  ).setFiles({
    name: "eggs.png",
    mimeType: "image/png",
    buffer: Buffer.from(png ?? "", "base64"),
  });
  await expect(page.getByTestId("listing-image").locator("img")).toBeVisible();
};

const bootAccount = async (
  browser: Browser,
  label: string,
): Promise<Account> => {
  const identity = await createSeedIdentity();
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { ...MOBILE_VIEWPORT },
  });
  const page = await context.newPage();
  const errors = watchAppErrors(page, label);
  await setBaseStorage(page);
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await stubBlossom(page);
  await gotoRoute(page, "wallet");
  await waitForNetworkReady(page);
  await expectNoBootErrorPanel(page, label);
  await expectSingleLoad(page, label);
  return { context, errors, identity, label, page };
};

test("a listing and the cash intent reach a contact who saved the author back", async ({
  browser,
}) => {
  const a = await bootAccount(browser, "A");
  const b = await bootAccount(browser, "B");

  try {
    await test.step("A and B save each other", async () => {
      await saveContactByNpub(a.page, b.identity.npub);
      await saveContactByNpub(b.page, a.identity.npub);
    });

    await test.step("B has nothing from contacts yet", async () => {
      await gotoRoute(b.page, "collaboration/listings");
      await expect(b.page.getByTestId("peer-listing")).toHaveCount(0);
    });

    await test.step("A adds a listing with a description and a photo, priced in the display unit", async () => {
      await gotoRoute(a.page, "collaboration/listings/new");
      await a.page.getByTestId("listing-title").fill("Eggs from the garden");
      await a.page.getByTestId("listing-amount").fill("90");
      await a.page.getByTestId("listing-unit").fill("per 10 pieces");
      await a.page
        .getByTestId("listing-description")
        .fill("Free range.\nPick up in Brno.");
      if (uploadsPhotos()) await addPhoto(a.page);
      await a.page.getByTestId("listing-save").click();
      await expectRoute(a.page, "collaboration/listings");
      const own = a.page.getByTestId("own-listing");
      await expect(own).toHaveCount(1);
      await expect(own).toContainText("Eggs from the garden");
      await expect(own).toContainText("90 sat");
    });

    await test.step("A offers cash", async () => {
      await gotoRoute(a.page, "collaboration/cash");
      await a.page.getByRole("radio", { name: "I have cash" }).click();
      await expect(
        a.page.getByRole("radio", { name: "I have cash" }),
      ).toHaveAttribute("aria-checked", "true");
    });

    await test.step("B sees A's listing and cash intent", async () => {
      await gotoRoute(b.page, "collaboration/listings");
      const peer = b.page.getByTestId("peer-listing");
      await expect(peer).toHaveCount(1, { timeout: 60_000 });
      await expect(peer).toContainText("Eggs from the garden");
      await expect(peer).toContainText("per 10 pieces");
      await expect(peer).toContainText("90 sat");

      await peer.click();
      if (uploadsPhotos())
        await expect(
          b.page.getByRole("img", { name: "Eggs from the garden" }),
        ).toBeVisible();
      await expect(b.page.getByTestId("listing-description")).toHaveText(
        "Free range.\nPick up in Brno.",
      );
      await expect(b.page.getByTestId("listing-reply")).toBeVisible();

      await gotoRoute(b.page, "collaboration/cash");
      await expect(
        b.page.getByRole("heading", { name: "Offer cash" }).locator(".."),
      ).not.toContainText("None of your contacts yet", { timeout: 60_000 });

      await gotoRoute(b.page, "collaboration");
      await expect(b.page.getByTestId("open-listings")).toContainText(
        "1 listing",
      );
      await expect(b.page.getByTestId("open-cash")).toContainText(
        "1 contact exchanges",
      );
    });

    await test.step("B replies to the listing in A's chat", async () => {
      await gotoRoute(b.page, "collaboration/listings");
      await b.page.getByTestId("peer-listing").click();
      await b.page.getByTestId("listing-reply").click();
      await expect.poll(() => routeOf(b.page)).toMatch(/^chat\/[^/]+$/);
      await expect(b.page.getByTestId("chat-compose")).toContainText(
        "Eggs from the garden",
      );
      await chatInput(b.page).fill("Are there any left?");
      await sendButton(b.page).click();
      const sent = b.page.locator(
        '[data-testid="chat-message"][data-direction="out"]',
      );
      await expect(sent.getByTestId("chat-shared-listing")).toContainText(
        "Eggs from the garden",
      );
      await expect(sent).toContainText("Are there any left?");
      await expect(b.page.getByTestId("chat-compose")).not.toContainText(
        "Eggs from the garden",
      );
    });

    await test.step("A opens the copy from the message as their own listing", async () => {
      await gotoRoute(a.page, "contacts");
      await savedContactRows(a.page).first().click();
      await expect.poll(() => routeOf(a.page)).toMatch(/^chat\/[^/]+$/);
      const chatUrl = a.page.url();
      const received = a.page.locator(
        '[data-testid="chat-message"][data-direction="in"]',
      );
      await expect(received).toContainText("Are there any left?", {
        timeout: 60_000,
      });
      await expect(received).not.toContainText("linky:listing:v1:");
      const card = received.getByTestId("chat-shared-listing");
      await expect(card).toContainText("Your listing");
      await expect(card).toContainText("Free range.");

      await card.click();
      await expect
        .poll(() => routeOf(a.page))
        .toMatch(
          onExpoBuild()
            ? new RegExp(`^collaboration/listing/${SALTED}/m/${SALTED}$`)
            : /^collaboration\/listings\/npub1[^/]+\/[^/]+\/m\//,
        );
      await expect(
        a.page.getByRole("heading", { name: "Eggs from the garden" }),
      ).toBeVisible();
      if (uploadsPhotos())
        await expect(
          a.page.getByRole("img", { name: "Eggs from the garden" }),
        ).toBeVisible();
      await a.page.getByRole("button", { name: "Back" }).click();
      await expect(a.page).toHaveURL(chatUrl);
    });

    await test.step("A withdraws the listing and B stops seeing it", async () => {
      await gotoRoute(a.page, "collaboration/listings");
      await a.page.getByTestId("own-listing").click();
      await a.page.getByTestId("listing-edit").click();
      await expect
        .poll(() => routeOf(a.page))
        .toMatch(/^collaboration\/listings\/[^/]+$/);
      await a.page.getByRole("button", { name: "Remove listing" }).click();
      await expectRoute(a.page, "collaboration/listings");
      await expect(a.page.getByTestId("own-listing")).toHaveCount(0);

      await gotoRoute(b.page, "collaboration/listings");
      await expect(b.page.getByTestId("peer-listing")).toHaveCount(0, {
        timeout: 60_000,
      });
    });

    for (const account of [a, b]) account.errors.assertClean();
  } finally {
    await Promise.all([a.context.close(), b.context.close()]);
  }
});

test("a network listing reaches a contact's contact, listed through the contact it came by", async ({
  browser,
}) => {
  const a = await bootAccount(browser, "A");
  const b = await bootAccount(browser, "B");
  const c = await bootAccount(browser, "C");

  try {
    await test.step("A and B save each other, and so do B and C", async () => {
      await saveContactByNpub(a.page, b.identity.npub);
      await saveContactByNpub(b.page, a.identity.npub);
      await saveContactByNpub(b.page, c.identity.npub);
      await saveContactByNpub(c.page, b.identity.npub);
    });

    await test.step("A adds a listing for the network", async () => {
      await gotoRoute(a.page, "collaboration/listings/new");
      await a.page.getByTestId("listing-title").fill("Old bike");
      await a.page.getByTestId("listing-amount").fill("900");
      await a.page.getByTestId("listing-unit").fill("piece");
      await a.page.getByRole("radio", { name: "Network" }).click();
      await a.page.getByTestId("listing-save").click();
      await expectRoute(a.page, "collaboration/listings");
      await expect(a.page.getByTestId("own-listing")).toContainText("Network");
    });

    await test.step("B sees A as the seller", async () => {
      await gotoRoute(b.page, "collaboration/listings");
      const peer = b.page.getByTestId("peer-listing");
      await expect(peer).toHaveCount(1, { timeout: 60_000 });
      await expect(peer.getByTestId("listing-seller")).toBeVisible();
      await expect(peer.getByTestId("listing-placeholder")).toBeVisible();
    });

    await test.step("C sees it through B, sees A on its detail and asks B about it", async () => {
      await gotoRoute(c.page, "collaboration/listings");
      const peer = c.page.getByTestId("peer-listing");
      await expect(peer).toHaveCount(1, { timeout: 60_000 });
      await expect(peer).toContainText("Old bike");
      await expect(peer.getByTestId("listing-via")).toBeVisible();
      await expect(peer.getByTestId("listing-seller")).toHaveCount(0);

      await peer.click();
      await expect(c.page.getByTestId("listing-author")).toBeVisible();
      await c.page.getByTestId("listing-ask-via").click();
      await expect
        .poll(() => routeOf(c.page))
        .toMatch(/^chat\/(?!unknown)[^/]+$/);
      await expect(c.page.getByTestId("chat-compose")).toContainText(
        "Old bike",
      );
    });

    await test.step("C writes to A directly and stays an unknown sender to A", async () => {
      await gotoRoute(c.page, "collaboration/listings");
      await c.page.getByTestId("peer-listing").click();
      await c.page.getByTestId("listing-contact-author").click();
      // The Expo path salts the chat id, so there only A's list below tells that C wrote as an unknown sender.
      if (onExpoBuild())
        await expect
          .poll(() => routeOf(c.page))
          .toMatch(new RegExp(`^chat/${SALTED}$`));
      else await expect(c.page).toHaveURL(/#chat\/unknown(:|%3A)[0-9a-f]+$/);
      await expect(c.page.getByTestId("chat-compose")).toContainText(
        "Old bike",
      );
      await sendButton(c.page).click();
      await expect(
        c.page
          .locator('[data-testid="chat-message"]')
          .filter({ hasText: "Old bike" }),
      ).toBeVisible();

      await gotoRoute(a.page, "contacts");
      await expect(unknownContactRows(a.page)).toHaveCount(1, {
        timeout: 60_000,
      });
    });

    await test.step("C hides the listing of A, who is no contact, and shows it again", async () => {
      await gotoRoute(c.page, "collaboration/listings");
      await c.page.getByTestId("peer-listing").click();
      await c.page.getByTestId("listing-hide").click();
      // The reload below must not cut off the write the screen shows done.
      await expect(c.page.getByTestId("listing-show")).toBeVisible();
      await gotoRoute(c.page, "collaboration/listings");
      await expect(c.page.getByTestId("hidden-listings")).toBeVisible();
      await expect(c.page.getByTestId("peer-listing")).toHaveCount(0);
      await c.page.getByTestId("hidden-listings").click();
      await c.page.getByTestId("peer-listing").click();
      await c.page.getByTestId("listing-show").click();
      await expect(c.page.getByTestId("listing-hide")).toBeVisible();
      await gotoRoute(c.page, "collaboration/listings");
      await expect(c.page.getByTestId("peer-listing")).toHaveCount(1);
      await expect(c.page.getByTestId("hidden-listings")).toHaveCount(0);
    });

    await test.step("A narrows it to the contacts and C stops seeing it", async () => {
      await gotoRoute(a.page, "collaboration/listings");
      await a.page.getByTestId("own-listing").click();
      await a.page.getByTestId("listing-edit").click();
      await a.page.getByRole("radio", { name: "Contacts" }).click();
      await a.page.getByTestId("listing-save").click();
      await expect(a.page.getByTestId("listing-audience")).toHaveText(
        "Contacts",
      );

      await gotoRoute(c.page, "collaboration/listings");
      await expect(c.page.getByTestId("peer-listing")).toHaveCount(0, {
        timeout: 60_000,
      });
    });

    for (const account of [a, b, c]) account.errors.assertClean();
  } finally {
    await Promise.all([
      a.context.close(),
      b.context.close(),
      c.context.close(),
    ]);
  }
});
