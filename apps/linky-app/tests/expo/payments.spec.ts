// Two Expo web accounts on the local stack pay each other through the
// conversation: one asks the other for 2 sat with a payment request, the
// other pays it once despite a double tap, and both see it paid, with the
// balances adding up on both sides.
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
import { expectRoute, routeOf } from "../helpers/routes";

const openChatWith = async (page: Page, name: string) => {
  await page.getByRole("tab", { name: "Contacts" }).click();
  await expectRoute(page, "contacts");
  await page
    .getByRole("button", { name, exact: true })
    .click({ timeout: 30_000 });
  await expect.poll(() => routeOf(page)).toMatch(/^chat\//);
};

const requestCard = (page: Page, status?: string) =>
  page.locator(
    `[data-testid=chat-payment-request-card]${status ? `[data-status=${status}]` : ""}:visible`,
  );

const balanceOf = async (page: Page) => {
  const chat = routeOf(page);
  await page.goto("/");
  await expectRoute(page, "wallet");
  const balance = await readBalanceSat(page);
  await page.goto(`/${chat}`);
  return balance;
};

test("a payment request made in a chat is paid once by the other account and shown paid on both sides", async ({
  browser,
}) => {
  test.setTimeout(300_000);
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
      await expectRoute(bob.page, bobChat);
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

    await test.step("both still see it paid after a reload", async () => {
      for (const account of [alice, bob]) {
        await account.page.reload();
        await expect(requestCard(account.page, "paid")).toHaveCount(1, {
          timeout: 60_000,
        });
      }
    });
    for (const watcher of errors) watcher.assertClean();
  } finally {
    await Promise.all([alice.context.close(), bob.context.close()]);
  }
});
