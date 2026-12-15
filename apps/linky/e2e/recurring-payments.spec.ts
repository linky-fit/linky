import { expect } from "@playwright/test";
import { readBalanceSat } from "./helpers/appState";
import {
  addLightningContact,
  expectHistory,
  expectPaidHistory,
  expectReceived,
  FUNDING_SAT,
  fundAndConnect,
  gotoOrder,
  invoicePaid,
  makeDue,
  MAX_FEE_SAT,
  nowSec,
  openForm,
  ORDER_SAT,
  payDue,
  readOrder,
  saveOrder,
  serveLightningAddress,
  test,
  triggerSchedulerPass,
} from "./helpers/recurringPayments";
import { openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { chooseDefaultMint, topUp } from "./helpers/wallet";

test.describe.configure({ mode: "parallel" });
test.use({ actionTimeout: 20_000 });

const DAY_SEC = 24 * 3600;

test("a run two devices pay at once goes out once", async ({ bootAccount }) => {
  const a = await bootAccount("A");
  const b = await bootAccount("B");
  const a2 = await bootAccount("A2", { identity: a.identity, hidden: true });
  await test.step("fund and sync both payer devices", async () => {
    await chooseDefaultMint(b.page);
    await fundAndConnect(a, b);
    await expect
      .poll(() => readBalanceSat(a2.page), { timeout: 60_000 })
      .toBe(FUNDING_SAT);
    await openRoute(a2.page, "wallet/history");
    await openForm(a.page);
  });
  await saveOrder(a.page);
  await expect(shown(a2.page.getByTestId("recurring-order-card"))).toHaveCount(
    1,
  );
  await test.step("the visible A and the hidden A2 run a pass at once", async () => {
    const due = await makeDue(a.page);
    await expect
      .poll(async () => (await readOrder(a2.page)).nextDueAtSec, {
        timeout: 60_000,
        intervals: [100],
      })
      .toBe(due);
    await Promise.all([
      triggerSchedulerPass(a.page),
      triggerSchedulerPass(a2.page),
    ]);
  });
  await test.step("the contact receives one payment and both devices agree", async () => {
    const received = await expectReceived(b.page);
    for (const device of [a, a2]) {
      await expect
        .poll(async () => (await readOrder(device.page)).runCount, {
          timeout: 60_000,
        })
        .toBe(1);
    }
    for (const device of [a, a2]) await expectPaidHistory(device.page);
    await openRoute(a.page, "wallet");
    await openRoute(a2.page, "wallet");
    await expect
      .poll(
        async () => {
          const balance = await readBalanceSat(a.page);
          return balance === (await readBalanceSat(a2.page)) ? balance : null;
        },
        { timeout: 60_000 },
      )
      .toBeGreaterThanOrEqual(FUNDING_SAT - ORDER_SAT - MAX_FEE_SAT);
    expect(await readBalanceSat(b.page)).toBe(received);
  });
});

test("a contact with only a Lightning address is paid by melting the envelope", async ({
  bootAccount,
  request,
}) => {
  const a = await bootAccount("A");
  const quoteIds = await serveLightningAddress(a.page, request);
  await test.step("fund A and save a Lightning-only contact", async () => {
    await topUp(a.page, FUNDING_SAT);
    await expect.poll(() => readBalanceSat(a.page)).toBe(FUNDING_SAT);
    await addLightningContact(a.page);
    await openForm(a.page);
  });
  await saveOrder(a.page);
  expect((await readOrder(a.page)).rail).toBe("lightning");
  await test.step("the due run pays the contact's invoice once", async () => {
    await payDue(a.page);
    expect(quoteIds).toHaveLength(1);
    expect(await invoicePaid(request, quoteIds[0] ?? "")).toBe(true);
    await expectPaidHistory(a.page);
  });
  await test.step("the paid run moves on and nothing more is paid", async () => {
    const order = await readOrder(a.page);
    expect(order.runCount).toBe(1);
    expect(order.nextDueAtSec).toBeGreaterThan(nowSec() + DAY_SEC / 2);
    await openRoute(a.page, "wallet");
    const balance = await readBalanceSat(a.page);
    // Paid once: the swap into the envelope and the melt each cost fees.
    expect(balance).toBeLessThanOrEqual(FUNDING_SAT - ORDER_SAT);
    expect(balance).toBeGreaterThan(FUNDING_SAT - 2 * ORDER_SAT);
    expect(quoteIds).toHaveLength(1);
  });
  await test.step("two taps on Delete remove the payment", async () => {
    await gotoOrder(a.page);
    await a.page.getByRole("button", { name: "Delete", exact: true }).click();
    await a.page
      .getByRole("button", { name: "Click once more to delete.", exact: true })
      .click();
    await expectHistory(a.page);
    await expect(shown(a.page.getByTestId("recurring-order-card"))).toHaveCount(
      0,
    );
  });
});
