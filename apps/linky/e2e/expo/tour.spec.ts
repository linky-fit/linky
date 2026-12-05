// The Expo web build's onboarding: a new account's checklist starts the
// add-contact tour, whose ring follows the user from the bottom bar to the
// profile's QR code and back to the add button, and ends once the form
// closes; the checklist, once hidden, stays hidden after a reload.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { MOBILE_VIEWPORT, setBaseStorage } from "../helpers/appState";
import { watchAppErrors } from "../helpers/diagnostics";
import { stubFiatRates, stubThirdPartyAssets } from "../helpers/network";
import { expectRoute } from "../helpers/routes";

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

const visible = (page: Page, testId: string) =>
  page.locator(`[data-testid=${testId}]:visible`).first();
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true }).click();
const card = (page: Page) => page.getByRole("dialog");

/** The tour's highlight: the one dimmed piece the overlay draws with a border. */
const ringBox = (page: Page) =>
  page.evaluate(() => {
    const ring = [...document.querySelectorAll("div[aria-hidden=true]")].find(
      (element) => getComputedStyle(element).borderTopWidth === "2px",
    );
    const box = ring?.getBoundingClientRect();
    return box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null;
  });

/** The ring is drawn around `target`'s centre, no more than its padding larger. */
const expectRingAround = async (page: Page, target: Locator) => {
  await expect
    .poll(async () => {
      const [ring, box] = await Promise.all([
        ringBox(page),
        target.boundingBox(),
      ]);
      if (!ring || !box) return false;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      return (
        cx > ring.x &&
        cx < ring.x + ring.w &&
        cy > ring.y &&
        cy < ring.y + ring.h &&
        ring.w <= box.width + 17 &&
        ring.h <= box.height + 17
      );
    })
    .toBe(true);
};

test("the checklist's add-contact tour highlights each step's target and ends with the form", async ({
  page,
}) => {
  const errors = watchAppErrors(page, "expo");
  await setBaseStorage(page);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);

  await test.step("a new account sees the checklist on the contacts tab", async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "Create a profile" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Confirm profile" }).click();
    await expectRoute(page, "wallet");
    await tab(page, "Contacts");
    await expect(visible(page, "onboarding-checklist")).toContainText(
      "Completed 0/10",
    );
  });

  await test.step("the tour follows the user to the QR code and back to the add button", async () => {
    await visible(page, "onboarding-checklist")
      .getByRole("button", { name: "Show how" })
      .click();
    await expect(card(page)).toContainText("1 / 4");
    await expectRingAround(page, visible(page, "profile-qr-button"));

    await tab(page, "Profile");
    await expect(card(page)).toContainText("2 / 4");
    await expectRingAround(
      page,
      page.getByRole("button", { name: "Copy" }).first(),
    );

    await tab(page, "Contacts");
    await expect(card(page)).toContainText("3 / 4");
    await expectRingAround(page, visible(page, "contact-add-button"));
  });

  await test.step("the scan step has no target yet, and leaving the form ends the tour", async () => {
    await visible(page, "contact-add-button").click();
    await expectRoute(page, "contact/new");
    await expect(card(page)).toContainText("4 / 4");
    await expect.poll(() => ringBox(page)).toBeNull();
    await visible(page, "topbar-back").click();
    await expectRoute(page, "contacts");
    await expect(card(page)).toHaveCount(0);
  });

  await test.step("a hidden checklist stays hidden after a reload", async () => {
    await visible(page, "onboarding-checklist")
      .getByRole("button", { name: "Hide checklist" })
      .click();
    await expect(visible(page, "onboarding-checklist")).toHaveCount(0);
    await page.reload();
    await tab(page, "Contacts");
    await expect(page.getByRole("heading", { name: "Contacts" })).toBeVisible();
    await expect(page.getByTestId("onboarding-checklist")).toHaveCount(0);
  });

  errors.assertClean();
});
