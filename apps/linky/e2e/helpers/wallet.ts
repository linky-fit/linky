import type { Page } from "@playwright/test";
import { onExpoBuild, openRoute } from "./routes";
import { guided, shown } from "./targets";

/**
 * Types the amount, opens the invoice, and leaves before the claim completes,
 * exactly as a user would. Waits for the mint quote rather than the QR: the
 * local FakeWallet mint reports a quote as paid on its first status poll, so
 * the QR can be replaced by the paid overlay within tens of milliseconds.
 */
export const topUp = async (page: Page, sats: number): Promise<void> => {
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
  await guided(page, "topup-show-invoice").click();
  await quoteCreated;
  await openRoute(page, "wallet");
};

/** The proofs page's available section; the Expo screen leaves it unlabelled, so its title names it. */
export const availableProofs = (page: Page) =>
  onExpoBuild()
    ? shown(page.getByTestId("proof-section-title")).filter({
        hasText: "Available ·",
      })
    : page.getByLabel("Available", { exact: true });
