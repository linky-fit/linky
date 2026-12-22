import { expect, test } from "@playwright/test";
import { newAccount, saveContact, visible } from "./helpers/expoAccounts";
import { savedContactId } from "./helpers/contacts";
import { gotoRoute, expectRoute, openRoute } from "./helpers/routes";

test("a contact's encrypted warnings arrive and withdraw independently for a listing and its author", async ({
  browser,
}) => {
  const [seller, reporter, reader] = await Promise.all([
    newAccount(browser, "Alex"),
    newAccount(browser, "Anna"),
    newAccount(browser, "David"),
  ]);
  const sellerPage = seller.page,
    reporterPage = reporter.page,
    readerPage = reader.page;
  try {
    await Promise.all([
      saveContact(sellerPage, reporter.npub),
      saveContact(reporterPage, reader.npub),
      saveContact(readerPage, reporter.npub),
    ]);
    await Promise.all([
      saveContact(sellerPage, reader.npub),
      saveContact(reporterPage, seller.npub),
      saveContact(readerPage, seller.npub),
    ]);
    await gotoRoute(sellerPage, "collaboration/listings/new");
    await visible(sellerPage, "listing-title").fill("Weekend bike rental");
    await visible(sellerPage, "listing-unit").fill("per day");
    await visible(sellerPage, "listing-save").click();
    await expectRoute(sellerPage, "collaboration/listings");
    for (const page of [reporterPage, readerPage]) {
      await gotoRoute(page, "collaboration/listings");
      await visible(page, "peer-listing").click({ timeout: 30000 });
    }
    await visible(reporterPage, "listing-report").click();
    await expect(visible(reporterPage, "confirm-report")).toBeVisible();
    await visible(reporterPage, "confirm-report").click();
    await expect(visible(readerPage, "listing-warning")).toContainText("Anna", {
      timeout: 30000,
    });
    for (const page of [reporterPage, readerPage])
      await openRoute(
        page,
        "chat/" + (await savedContactId(page, seller.npub)),
      );
    await visible(reporterPage, "peer-safety").click();
    await expect(visible(reporterPage, "confirm-report")).toBeVisible();
    await visible(reporterPage, "confirm-report").click();
    await expect(visible(readerPage, "peer-warning")).toContainText("Anna", {
      timeout: 30000,
    });
    await visible(readerPage, "peer-warning")
      .getByRole("button", { name: "Dismiss warning" })
      .click();
    await expect(visible(readerPage, "peer-warning")).toHaveCount(0);
    await gotoRoute(reporterPage, "settings/blocked");
    await expect(visible(reporterPage, "my-report")).toHaveCount(2);
    await gotoRoute(readerPage, "collaboration/listings");
    await visible(readerPage, "peer-listing").click();
    await expect(visible(readerPage, "listing-warning")).toBeVisible();
    await visible(reporterPage, "my-report").first().click();
    await visible(reporterPage, "confirm-report").click();
    await expect(visible(reporterPage, "my-report")).toHaveCount(1);
    await visible(reporterPage, "my-report").click();
    await visible(reporterPage, "confirm-report").click();
    await expect(visible(readerPage, "listing-warning")).toHaveCount(0, {
      timeout: 30000,
    });
  } finally {
    await Promise.all(
      [seller, reporter, reader].map((account) => account.context.close()),
    );
  }
});
