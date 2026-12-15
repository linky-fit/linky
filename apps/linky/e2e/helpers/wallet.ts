import { mintUrl } from "../../../../packages/linkshu/tests/integration/helpers";
import { expect, type Page } from "@playwright/test";
import { visible } from "./expoAccounts";
import { openRoute } from "./routes";
import { shown } from "./targets";

/** Set up an existing wallet that explicitly trusts the local mint. */
export const chooseDefaultMint = async (page: Page, mint = mintUrl) => {
  await openRoute(page, "advanced/mints/new");
  await visible(page, "mint-url").fill(mint);
  await visible(page, "mint-add-submit").click();
  const badge = visible(page, "mint-detail-badges").getByText("Default", {
    exact: true,
  });
  const setDefault = visible(page, "mint-set-default");
  await expect(badge.or(setDefault)).toBeVisible();
  if (await setDefault.isVisible()) await setDefault.click();
  await expect(badge).toBeVisible();
  await openRoute(page, "wallet");
};

/**
 * Types the amount, opens the invoice, and leaves before the claim completes,
 * exactly as a user would. Waits for the mint quote rather than the QR: the
 * local FakeWallet mint reports a quote as paid on its first status poll, so
 * the QR can be replaced by the paid overlay within tens of milliseconds.
 */
export const topUp = async (page: Page, sats: number): Promise<void> => {
  await chooseDefaultMint(page);
  await openRoute(page, "wallet/topup");
  for (const digit of String(sats).split("")) {
    await page.getByRole("button", { exact: true, name: digit }).click();
  }
  const quoteCreated = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/mint/quote/bolt11",
    { timeout: 60_000 },
  );
  await visible(page, "topup-show-invoice").click();
  await quoteCreated;
  await openRoute(page, "wallet");
};

/** The proofs page's available section; the screen leaves it unlabelled, so its title names it. */
export const availableProofs = (page: Page) =>
  shown(page.getByTestId("proof-section-title")).filter({
    hasText: "Available ·",
  });
