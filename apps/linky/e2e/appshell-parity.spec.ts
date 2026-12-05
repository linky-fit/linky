import { createSlip39Share } from "@linky-fit/identity";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { MOBILE_VIEWPORT, setBaseStorage } from "./helpers/appState";
import { watchAppErrors } from "./helpers/diagnostics";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { visible } from "./helpers/expoAccounts";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
});

/** Counts React commits through the DevTools hook, which production React also calls. */
const countReactCommits = (page: Page) =>
  page.addInitScript(() => {
    Reflect.set(window, "e2eReactCommits", 0);
    Reflect.set(window, "__REACT_DEVTOOLS_GLOBAL_HOOK__", {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberRoot: () =>
        Reflect.set(
          window,
          "e2eReactCommits",
          Number(Reflect.get(window, "e2eReactCommits")) + 1,
        ),
    });
  });

/** A render loop commits without pause; a settled screen goes a whole poll interval without one. */
const expectRendersToSettle = async (page: Page) => {
  const commits = () =>
    page.evaluate(() => Number(Reflect.get(window, "e2eReactCommits")));
  let previous = await commits();
  expect(previous, "the DevTools hook saw no React commit").toBeGreaterThan(0);
  await expect
    .poll(
      async () => {
        const current = await commits();
        const settled = current === previous;
        previous = current;
        return settled;
      },
      { intervals: [250] },
    )
    .toBe(true);
};

test("gates a signed-out wallet without render loops and restores from SLIP-39", async ({
  page,
}) => {
  const errors = watchAppErrors(page, "signed out");
  const slip39Share = await Effect.runPromise(createSlip39Share());
  await setBaseStorage(page);
  await countReactCommits(page);
  await page.setViewportSize({ ...MOBILE_VIEWPORT });

  await page.goto("/#wallet");
  await expect(
    page.getByRole("button", { name: "Create a profile" }),
  ).toBeVisible();
  await expect(visible(page, "contact-add-button")).toHaveCount(0);
  await expectRendersToSettle(page);
  errors.assertClean();

  await page.getByRole("button", { name: "I already have a profile" }).click();
  // The form submits a whole phrase in the first slot and restarts on the restored account.
  const reloadFinished = page.waitForEvent("load");
  await page.getByLabel("Word 1", { exact: true }).fill(slip39Share);
  await reloadFinished;
  await page.goto("/#wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible({
    timeout: 30_000,
  });
});
