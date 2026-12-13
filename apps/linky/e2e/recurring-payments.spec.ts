import { expect, type Page } from "@playwright/test";
import { Schema as S } from "effect";
import { targetMintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";

h.test.describe.configure({ mode: "parallel" });
h.test.use({ actionTimeout: 20_000 });
const OrderS = S.Struct({
  id: S.String,
  amount: S.Number,
  unit: S.String,
  rail: S.String,
  progress: S.fromJsonString(
    S.Struct({ runCount: S.Number, nextDueAtSec: S.Number }),
  ),
  lastRunStatus: S.NullOr(S.String),
});
const InRow = S.Struct({
  direction: S.Literal("in"),
  status: S.Literal("ok"),
  amount: S.Number,
});
const readOrder = async (p: Page) => {
  const rows = await h.rows(p, "contacts", "recurringPayment");
  expect(rows).toHaveLength(1);
  const { progress, ...o } = S.decodeUnknownSync(OrderS)(rows[0]);
  return { ...o, ...progress };
};
const openAndSave = async (p: Page) => {
  await h.open(p, "wallet/history");
  await h.tid(p, "recurring-add-button").click();
  await h.at(p, "wallet/recurring/new");
  await h.tid(p, "recurring-picker-contact").click();
  await h.typeAmount(p, 10);
  await p.getByRole("radio", { name: "Daily", exact: true }).click();
  const d = new Date(Date.now() + 7_200_000);
  const z = (n: number) => String(n).padStart(2, "0");
  await p
    .getByLabel("First payment", { exact: true })
    .fill(
      `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`,
    );
  await h.tap(p, "Set up recurring payment");
  await h.at(p, "wallet/history");
  const card = h.tid(p, "recurring-order-card");
  await h.cnt(card, 1);
  await h.has(card, "daily");
  await card.click();
  await h.routeMatch(p, /^wallet\/recurring\/[^/]+$/);
};
const makeDue = async (p: Page, at = h.nowSec()) => {
  const { id } = await readOrder(p);
  await p.evaluate(([id, sec]) => __linkyE2E!.makeRecurringDue(id, sec), [
    id,
    at,
  ] as const);
  return at;
};
const trigger = (p: Page) =>
  p.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    if (document.hidden) window.dispatchEvent(new Event("online"));
  });
const checkPaid = async (p: Page) => {
  await h.open(p, "wallet/history");
  const pill = h.tid(p, "transaction-recurring-pill");
  await h.teq(pill, "daily");
  await h.tid(p, "transaction-card").filter({ has: pill }).click();
  await h.tap(p, "Recurring payment");
  await h.at(p, `wallet/recurring/${(await readOrder(p)).id}`);
  await h.teq(h.lbl(p, "Payments made"), "1");
  await h.has(h.lbl(p, "Last payment"), "paid");
};

h.test(
  "a run two devices pay at once goes out once",
  async ({ bootAccount: boot }) => {
    const [a, b] = await h.pair(boot, "A", "B", { singleLoad: true });
    const a2 = await boot("A2", {
      identity: a.identity,
      hidden: true,
      singleLoad: true,
    });
    await h.open(a.page, "wallet");
    await h.fund(a.page, 100);
    await h.wBal(b.page, 0);
    await h.eqBal(a2.page, 100);
    await h.open(a2.page, "wallet/history");
    await openAndSave(a.page);
    await h.cnt(h.tid(a2.page, "recurring-order-card"), 1);
    const due = await makeDue(a.page);
    await expect
      .poll(async () => (await readOrder(a2.page)).nextDueAtSec, {
        timeout: 60_000,
        intervals: [100],
      })
      .toBe(due);
    await Promise.all([trigger(a.page), trigger(a2.page)]);
    let rx = 0;
    await expect(async () => {
      const inc = (await h.rows(b.page, "transactions", "transaction")).filter(
        S.is(InRow),
      );
      expect(inc).toHaveLength(1);
      rx = inc[0]?.amount ?? 0;
    }).toPass({ timeout: 60_000 });
    expect(rx).toBeGreaterThanOrEqual(8);
    expect(rx).toBeLessThan(10);
    await h.eqBal(b.page, rx);
    for (const d of [a, a2]) {
      await h.be(async () => (await readOrder(d.page)).runCount, 1, 60_000);
      await checkPaid(d.page);
      await h.open(d.page, "wallet");
    }
    await h
      .poll(async () => {
        const bal = await h.bal(a.page);
        return bal === (await h.bal(a2.page)) ? bal : null;
      })
      .toBeGreaterThanOrEqual(88);
    expect(await h.bal(b.page)).toBe(rx);
  },
);

h.test(
  "a contact with only a Lightning address is paid by melting the envelope",
  async ({ bootAccount: boot }) => {
    const quotes: string[] = [];
    const { page: p } = await boot("A", {
      singleLoad: true,
      setup: (pg) =>
        h.stubLnurl(pg, "lnurl.test", targetMintUrl, (_u, q) => quotes.push(q)),
    });
    await h.fund(p, 100);
    await h.addLnContact(p, "carol@lnurl.test");
    await h.at(p, "contacts");
    await openAndSave(p);
    expect((await readOrder(p)).rail).toBe("lightning");
    await makeDue(p);
    await trigger(p);
    await h.see(
      p.getByRole("status").filter({ hasText: /Sent\s*10\s*sat/ }),
      60_000,
    );
    expect(quotes).toHaveLength(1);
    expect(["PAID", "ISSUED"]).toContain(
      await h.quoteState(targetMintUrl, "mint", quotes[0] ?? ""),
    );
    await checkPaid(p);
    const order = await readOrder(p);
    expect(order.runCount).toBe(1);
    expect(order.nextDueAtSec).toBeGreaterThan(h.nowSec() + 43_200);
    await h.open(p, "wallet");
    const bal = await h.bal(p);
    expect(bal).toBeLessThanOrEqual(90);
    expect(bal).toBeGreaterThan(80);
    expect(quotes).toHaveLength(1);
    await h.open(p, `wallet/recurring/${order.id}`);
    await h.tap(p, "Delete");
    await h.tap(p, "Click once more to delete.");
    await h.at(p, "wallet/history");
    await h.cnt(h.tid(p, "recurring-order-card"), 0);
  },
);
