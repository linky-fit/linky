import { compactSlip39Input } from "@linky-fit/linky-core/utils/slip39Input";
import { createSlip39Share } from "@linky-fit/identity";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
});

const disableOpfs = async (page: Page) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, "getDirectory", {
      configurable: true,
      value: () =>
        Promise.reject(
          new DOMException("OPFS is unavailable", "NotSupportedError"),
        ),
      writable: true,
    });
  });
};

test("restores an account when private browsing disables OPFS", async ({
  page,
}) => {
  const slip39Share = await Effect.runPromise(createSlip39Share());
  await setBaseStorage(page);
  await disableOpfs(page);
  await page.setViewportSize({ ...MOBILE_VIEWPORT });

  await page.goto("/#wallet");
  await page
    .getByRole("button", { name: "Continue with temporary session" })
    .click();
  await page.getByRole("button", { name: "I already have a profile" }).click();
  const reloadFinished = page.waitForEvent("load");
  await page
    .getByLabel("Recovery seed", { exact: true })
    .fill(compactSlip39Input(slip39Share));
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // The consent is remembered in sessionStorage, so the restart after the
  // restore boots straight into the in-memory session without asking again.
  await reloadFinished;
  await page.goto("/#wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("button", { name: "Continue with temporary session" }),
  ).toHaveCount(0);
});
