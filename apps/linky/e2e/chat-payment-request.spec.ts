import { expect, type Page } from "@playwright/test";
import * as h from "./helpers";

const paidCards = (p: Page) =>
  h.shown(
    p.locator('[data-testid="chat-payment-request-card"][data-status="paid"]'),
  );
const checkBalReturn = async (p: Page, bal: number) => {
  const chat = h.routeOf(p);
  await h.open(p, "wallet");
  await h.eqBal(p, bal);
  await p.goto(`/${chat}`);
};

h.test(
  "an incoming 2-sat chat request is paid and both sides see it paid",
  async ({ bootAccount: boot }) => {
    const [payer, req] = await h.pair(boot, "payer", "requester", {
      serviceWorkers: "allow",
      assets: false,
      swReady: true,
    });
    await h.open(payer.page, "wallet");
    await h.fund(payer.page, 50);
    await h.open(
      payer.page,
      `chat/${await h.savedContactId(payer.page, req.identity.npub)}`,
    );
    await h.visible(req.page, "chat-request").click();
    await h.tap(req.page, "Clear form");
    await h.tap(req.page, "2");
    await h.visible(req.page, "pay-send").click();
    await h.routeMatch(req.page, /^chat\/[0-9a-f]{16}$/);
    const inc = h.tid(payer.page, "chat-payment-request-card");
    await h.cnt(inc, 1);
    await h.has(inc, /2\s*sat/);
    await inc.getByRole("button", { name: "Pay", exact: true }).click();
    await h.cnt(paidCards(payer.page), 1);
    await h.cnt(paidCards(req.page), 1);
    await expect(h.visible(payer.page, "chat-pay")).toBeEnabled();
    await checkBalReturn(payer.page, 46);
    await checkBalReturn(req.page, 2);
    for (const d of [payer, req]) {
      await h.cnt(d.page.getByText(/Payment failed:/), 0);
      await d.page.reload();
      await h.cnt(paidCards(d.page), 1);
    }
  },
);
