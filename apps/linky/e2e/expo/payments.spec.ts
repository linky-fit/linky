// Two Expo web accounts on the local stack pay each other: one asks the other
// for 2 sat with a payment request in their conversation, the other pays it
// once despite a double tap, and both see it paid; then the payer creates a
// recurring payment to the requester due at once, whose first run is paid
// once, the balances adding up on both sides. A second pair runs a proxy
// payment: the offerer types a bank payment in by hand and offers it to a
// contact who pays in CZK, who accepts it, gets the bank details, marks the
// transfer paid and is paid its sats once, every committing button tapped twice.
import { expect, test, type Page } from "@playwright/test";
import { readBalanceSat } from "../helpers/appState";
import { watchAppErrors } from "../helpers/diagnostics";
import {
  newAccount,
  saveContact,
  topUpExpo,
  typeAmount,
  visible,
} from "../helpers/expoAccounts";
import { dateTimeLocal } from "../helpers/recurringPayments";
import {
  publishProfileStatusToRelay,
  waitForProfileStatusOnRelay,
} from "../helpers/relay";
import { expectRoute, gotoRoute, openRoute, routeOf } from "../helpers/routes";

const openChatWith = async (page: Page, name: string) => {
  await page.getByRole("tab", { name: "Contacts" }).click();
  await expectRoute(page, "contacts");
  await page
    .getByRole("button", { name, exact: true })
    .click({ timeout: 30_000 });
  await expect.poll(() => routeOf(page)).toMatch(/^chat\//);
};

/** Goes back through the pushed screens until the tab bar shows, keeping in-memory state. */
const backToTabs = async (page: Page) => {
  const back = visible(page, "topbar-back");
  await expect(async () => {
    if (await back.count()) await back.first().click();
    await expect(page.getByRole("tab", { name: "Contacts" })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 30_000 });
};

const offerCard = (page: Page, status: string) =>
  page.locator(
    `[data-testid=chat-bank-payment-offer-card][data-status=${status}]:visible`,
  );

const requestCard = (page: Page, status?: string) =>
  page.locator(
    `[data-testid=chat-payment-request-card]${status ? `[data-status=${status}]` : ""}:visible`,
  );

/**
 * The page's current minute, read once at least half of it is left, so the
 * form still takes it as due when it is saved; the form refuses a past minute.
 */
const dueNowMinute = async (page: Page): Promise<Date> => {
  await expect
    .poll(() => page.evaluate(() => new Date().getSeconds()), {
      timeout: 45_000,
    })
    .toBeLessThan(30);
  return new Date(await page.evaluate(() => Date.now()));
};

/** Opens the wallet tab in the running app and reads its balance; a reload would cut a receive short. */
const balanceOf = async (page: Page) => {
  await openRoute(page, "wallet");
  return readBalanceSat(page);
};

/** Reloads the page once and waits for the wallet to show `balance`, so a balance read live is the one the wallet keeps. */
const expectBalanceAfterReload = async (page: Page, balance: number) => {
  await page.reload();
  await expect.poll(() => balanceOf(page)).toBe(balance);
};

test("a payment request is paid once and shown paid on both sides, and a recurring payment pays its first run once", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const [alice, bob] = await Promise.all([
    newAccount(browser, "Alice Pay"),
    newAccount(browser, "Bob Pay"),
  ]);
  const errors = [
    watchAppErrors(alice.page, "alice"),
    watchAppErrors(bob.page, "bob"),
  ];
  try {
    await topUpExpo(alice.page, 50);
    await saveContact(alice.page, bob.npub);
    await saveContact(bob.page, alice.npub);

    await test.step("Bob asks Alice for 2 sat and Alice pays it once despite a double tap", async () => {
      await openChatWith(bob.page, "Alice Pay");
      const bobChat = routeOf(bob.page);
      await visible(bob.page, "chat-request").click();
      await typeAmount(bob.page, 2);
      await visible(bob.page, "pay-send").click();
      await expect.poll(() => routeOf(bob.page)).toBe(bobChat);
      await expect(requestCard(bob.page, "requested")).toHaveCount(1, {
        timeout: 30_000,
      });

      await openChatWith(alice.page, "Bob Pay");
      await expect(requestCard(alice.page)).toHaveCount(1, { timeout: 30_000 });
      await expect(requestCard(alice.page)).toContainText(/2\s*sat/);
      await visible(alice.page, "chat-payment-request-pay").dblclick();

      await expect(requestCard(alice.page, "paid")).toHaveCount(1, {
        timeout: 60_000,
      });
      await expect(requestCard(bob.page, "paid")).toHaveCount(1, {
        timeout: 60_000,
      });
      // The dev mint takes one sat per swap; NUT-18 has the payer cover the requester's too, so it nets 2.
      await expect.poll(() => balanceOf(alice.page)).toBe(46);
      await expect.poll(() => balanceOf(bob.page), { timeout: 60_000 }).toBe(2);
    });

    await test.step("both still see it paid and keep their balances after a reload", async () => {
      for (const [account, peer, balance] of [
        [alice, "Bob Pay", 46],
        [bob, "Alice Pay", 2],
      ] as const) {
        await openChatWith(account.page, peer);
        await account.page.reload();
        await expect(requestCard(account.page, "paid")).toHaveCount(1, {
          timeout: 60_000,
        });
        await expect.poll(() => balanceOf(account.page)).toBe(balance);
      }
    });

    await test.step("a recurring payment Alice creates, due at once, pays its first run to Bob once", async () => {
      await gotoRoute(alice.page, "wallet/history");
      await visible(alice.page, "recurring-add-button").click();
      await expectRoute(alice.page, "wallet/recurring/new");
      await visible(alice.page, "recurring-picker-contact")
        .filter({ hasText: "Bob Pay" })
        .click();
      await typeAmount(alice.page, 3);
      await visible(alice.page, "recurring-first-run").fill(
        dateTimeLocal(await dueNowMinute(alice.page)),
      );
      await visible(alice.page, "recurring-save").dblclick();
      await expectRoute(alice.page, "wallet/history");
      await expect(visible(alice.page, "recurring-order-card")).toHaveCount(1);

      await expect
        .poll(() => balanceOf(bob.page), { timeout: 90_000 })
        .toBeGreaterThan(2);
      const bobAfter = await balanceOf(bob.page);
      const aliceAfter = await balanceOf(alice.page);
      expect(aliceAfter).toBeLessThanOrEqual(46 - 3);
      expect(aliceAfter).toBeGreaterThanOrEqual(46 - 3 - 3);

      await gotoRoute(alice.page, "wallet/history");
      await visible(alice.page, "recurring-order-card").click();
      await expect(visible(alice.page, "recurring-runs-count")).toContainText(
        "1",
      );
      // Two scheduler intervals later the run is still paid once.
      // eslint-disable-next-line no-restricted-properties -- asserting nothing more is paid
      await alice.page.waitForTimeout(35_000);
      await expect(visible(alice.page, "recurring-runs-count")).toContainText(
        "1",
      );
      await expectBalanceAfterReload(alice.page, aliceAfter);
      await expectBalanceAfterReload(bob.page, bobAfter);
    });
    for (const watcher of errors) watcher.assertClean();
  } finally {
    await Promise.all([alice.context.close(), bob.context.close()]);
  }
});

test("a proxy payment typed in by hand is accepted, paid at the bank and settled once in sats", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const [offerer, payer] = await Promise.all([
    newAccount(browser, "Olga Offer"),
    newAccount(browser, "Pavel Payer"),
  ]);
  const errors = [
    watchAppErrors(offerer.page, "offerer"),
    watchAppErrors(payer.page, "payer"),
  ];
  try {
    await topUpExpo(offerer.page, 100);
    const offererBefore = await readBalanceSat(offerer.page);

    await test.step("the payer advertises CZK before the offerer saves them", async () => {
      await payer.page.getByRole("tab", { name: "Collaboration" }).click();
      await visible(payer.page, "open-proxy").click();
      await expectRoute(payer.page, "proxy");
      const czk = payer.page.getByRole("switch", { name: "Payments in CZK" });
      await czk.click();
      // As in the Vite app, advertising asks for notifications first; this browser blocks service workers, so the test signs the status.
      const prompt = payer.page.getByRole("dialog", { name: "Notifications" });
      await expect(prompt).toBeVisible();
      await prompt.getByRole("button", { name: "Cancel" }).click();
      await expect(czk).not.toBeChecked();
      const nsec = await payer.page.evaluate(() =>
        localStorage.getItem("linky.nostr_nsec"),
      );
      if (!nsec) throw new Error("The payer has no nsec");
      await publishProfileStatusToRelay(nsec, ["CZK"]);
      await waitForProfileStatusOnRelay(payer.npub, "CZK");
      await backToTabs(payer.page);
      await saveContact(payer.page, offerer.npub);
      await saveContact(offerer.page, payer.npub);
      await openChatWith(payer.page, "Olga Offer");
    });

    await test.step("the offerer types the bank payment in and offers it once despite double taps", async () => {
      await offerer.page.getByRole("tab", { name: "Collaboration" }).click();
      await visible(offerer.page, "open-proxy").click();
      await visible(offerer.page, "proxy-enter-manually").click();
      await expectRoute(offerer.page, "wallet/bank-payment/new");
      await visible(offerer.page, "bank-payment-field-ACC").fill(
        "19-2000145399/0800",
      );
      await visible(offerer.page, "bank-payment-field-AM").fill("1");
      await visible(offerer.page, "bank-payment-edit-confirm").dblclick();
      await expectRoute(offerer.page, "wallet/bank-payment");
      await expect(visible(offerer.page, "bank-payment-row")).toHaveCount(1);
      const tile = visible(offerer.page, "bank-payment-offer-contact");
      await expect(tile).toHaveCount(1, { timeout: 60_000 });
      await expect(tile).toHaveAttribute("aria-pressed", "true");
      const ask = visible(offerer.page, "bank-payment-request");
      await expect(ask).toHaveText("Ask 1 contact to pay");
      await ask.dblclick();
      await expect
        .poll(() => routeOf(offerer.page), { timeout: 60_000 })
        .toMatch(/^chat\/[^/]+\/bank-payment-offer\/[^/]+$/);
    });

    await test.step("the payer's chat opens the offer, which they accept once", async () => {
      await expect
        .poll(() => routeOf(payer.page), { timeout: 60_000 })
        .toMatch(/^chat\/[^/]+\/bank-payment-offer\/[^/]+$/);
      await visible(payer.page, "bank-payment-offer-accept").dblclick();
    });

    await test.step("the bank details reach the payer, who marks the transfer paid once", async () => {
      await expect(
        payer.page.getByRole("img", { name: "Bank payment QR code" }),
      ).toBeVisible({ timeout: 60_000 });
      await payer.page.getByRole("button", { name: "Payment details" }).click();
      await expect(visible(payer.page, "bank-payment-fields")).toContainText(
        "CZ6508000000192000145399",
      );
      await visible(payer.page, "bank-payment-offer-paid").dblclick();
      await expect(
        payer.page.getByText("Waiting for your sats", { exact: false }),
      ).toBeVisible({ timeout: 60_000 });
      await backToTabs(payer.page);
      await openChatWith(payer.page, "Olga Offer");
      await expect(
        visible(payer.page, "chat-bank-payment-offer-card"),
        "one offer despite the double tap",
      ).toHaveCount(1);
    });

    await test.step("the offerer settles from the chat once and the payer gets the sats", async () => {
      await backToTabs(offerer.page);
      await openChatWith(offerer.page, "Pavel Payer");
      const settle = visible(offerer.page, "chat-bank-payment-offer-settle");
      await expect(settle).toBeEnabled({ timeout: 60_000 });
      let swaps = 0;
      offerer.page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/v1/swap") swaps++;
      });
      await settle.dblclick();
      await expect(offerCard(offerer.page, "settled")).toHaveCount(1, {
        timeout: 60_000,
      });
      expect(swaps, "one token made for the payer").toBe(1);
      // 1 CZK is 40 sat at the stubbed rate; the dev mint takes a sat per swap.
      await expect
        .poll(() => balanceOf(payer.page), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(38);
      const payerAfter = await balanceOf(payer.page);
      expect(payerAfter).toBeLessThanOrEqual(40);
      const offererAfter = await balanceOf(offerer.page);
      const spent = offererBefore - offererAfter;
      expect(spent).toBeGreaterThanOrEqual(40);
      expect(spent).toBeLessThan(80);
      await expectBalanceAfterReload(payer.page, payerAfter);
      await expectBalanceAfterReload(offerer.page, offererAfter);
    });
    for (const watcher of errors) watcher.assertClean();
  } finally {
    await Promise.all([offerer.context.close(), payer.context.close()]);
  }
});
