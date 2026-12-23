/**
 * Listings — real app instances that saved each other.
 *
 * A adds a listing with a description and a photo and says they offer cash;
 * both reach B through A's kind 34133 event on the relay, decrypted through
 * B's key slot, and B's detail page shows the description and decrypts the
 * photo from the stubbed Blossom server. B's own page stays empty until then,
 * which proves the content came from the relay. A withdraws it and B stops
 * seeing it.
 *
 * Needs the docker stack up — see playwright.config.ts.
 */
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
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import {
  createSeedIdentity,
  setSeedLoginStorage,
  type SeedIdentity,
} from "./helpers/identity";
import { saveContact } from "./helpers/expoAccounts";
import { shown } from "./helpers/targets";
import {
  stubBlossom,
  stubFiatRates,
  stubThirdPartyAssets,
  testPng,
} from "./helpers/network";
import { expectRoute, gotoRoute } from "./helpers/routes";

interface Account {
  context: BrowserContext;
  errors: ReturnType<typeof watchAppErrors>;
  identity: SeedIdentity;
  label: string;
  page: Page;
}

/** Encrypted uploads by url, served back to either browser. */
const blobs = new Map<string, Buffer>();

/** Picks a small generated PNG as the listing's photo and waits for its preview. */
const addPhoto = async (page: Page) => {
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByTestId("listing-image-add").click();
  await (
    await fileChooser
  ).setFiles({
    name: "eggs.png",
    mimeType: "image/png",
    buffer: Buffer.from(await testPng(page), "base64"),
  });
  await expect(page.getByTestId("listing-image").locator("img")).toBeVisible();
};

/** Waits until the listing's photo has decoded, not only until its element shows. */
const expectDecodedPhoto = async (page: Page, title: string) => {
  const photo = shown(page.getByRole("img", { name: title }));
  await expect(photo).toBeVisible();
  await expect
    .poll(() =>
      photo.evaluate((element) => {
        const image =
          element instanceof HTMLImageElement
            ? element
            : element.querySelector("img");
        return image !== null && image.complete && image.naturalWidth > 0;
      }),
    )
    .toBe(true);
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
  await stubBlossom(page, blobs);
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
    await test.step("A saves B and shares a cash preference", async () => {
      await saveContact(a.page, b.identity.npub);
      await a.page.evaluate(() => {
        localStorage.setItem("linky.inspector_enabled", "true");
      });
      await gotoRoute(a.page, "collaboration/cash");
      await a.page.getByRole("radio", { name: "I have cash" }).click();
      await expect(
        a.page.getByRole("radio", { name: "I have cash" }),
      ).toHaveAttribute("aria-checked", "true");
      await expect
        .poll(() =>
          a.page.evaluate(() =>
            window.__linkyE2E?.inspectorRows({ tag: "listings.published" }),
          ),
        )
        .toContainEqual(
          expect.objectContaining({
            payload: expect.objectContaining({ cash: "offer", recipients: 1 }),
          }),
        );
    });

    await test.step("B sees nothing before saving A back", async () => {
      await gotoRoute(b.page, "collaboration");
      await b.page.getByTestId("open-cash").click();
      await expect(b.page.getByTestId("cash-contact")).toHaveCount(0);
    });

    await test.step("B sees A's preference after saving A back", async () => {
      await gotoRoute(b.page, "wallet");
      await saveContact(b.page, a.identity.npub);
      await gotoRoute(b.page, "collaboration/cash");
      await expect(b.page.getByTestId("cash-contact")).toHaveCount(1, {
        timeout: 60_000,
      });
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
      await addPhoto(a.page);
      await a.page.getByTestId("listing-save").click();
      await expectRoute(a.page, "collaboration/listings");
      const own = a.page.getByTestId("own-listing");
      await expect(own).toHaveCount(1);
      await expect(own).toContainText("Eggs from the garden");
      await expect(own).toContainText("90 sat");
    });

    await test.step("B sees A's listing and cash intent", async () => {
      await gotoRoute(b.page, "collaboration/listings");
      const peer = b.page.getByTestId("peer-listing");
      await expect(peer).toHaveCount(1, { timeout: 60_000 });
      await expect(peer).toContainText("Eggs from the garden");
      await expect(peer).toContainText("per 10 pieces");
      await expect(peer).toContainText("90 sat");

      await peer.click();
      await expectDecodedPhoto(b.page, "Eggs from the garden");
      await expect(b.page.getByTestId("listing-description")).toHaveText(
        "Free range.\nPick up in Brno.",
      );

      await gotoRoute(b.page, "collaboration/cash");
      await expect(
        b.page
          .getByRole("heading", { name: "Wants more bitcoin" })
          .locator("..")
          .getByTestId("cash-contact"),
      ).toBeVisible();
    });

    await test.step("A withdraws the listing and B stops seeing it", async () => {
      await gotoRoute(a.page, "collaboration/listings");
      await a.page.getByTestId("own-listing").click();
      await a.page.getByTestId("listing-edit").click();
      const remove = a.page.getByRole("button", { name: "Remove listing" });
      await remove.click();
      await remove.click();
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
