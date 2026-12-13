import { expect, type Page } from "@playwright/test";
import { Schema } from "effect";
import { readBalanceSat, relaunchApp } from "../e2e/helpers/appState";
import { addContactByNpub } from "../e2e/helpers/contacts";
import { visible } from "../e2e/helpers/expoAccounts";
import { shardRows } from "../e2e/helpers/linkyHooks";
import { enterAmount, test } from "../e2e/helpers/recurringPayments";
import { openRoute } from "../e2e/helpers/routes";
import { topUp } from "../e2e/helpers/wallet";
import { median, throttleCpu, writeBenchResult } from "./helpers";

const HISTORY = Number(process.env.BENCH_HISTORY_SENDS ?? 300);
const RUNS = Number(process.env.BENCH_RUNS ?? 5);
const CPU = Number(process.env.BENCH_CPU_THROTTLE ?? 1);
const LABEL = process.env.BENCH_LABEL ?? "run";
const PageSchema = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      at: Schema.Number,
      tag: Schema.String,
      payload: Schema.Struct({ step: Schema.optional(Schema.String) }),
    }),
  ),
  cursor: Schema.Number,
});

const stepsSince = async (page: Page, since: number) => {
  const steps: Record<string, number> = {};
  let t0: number | null = null;
  for (let c = 0; ; ) {
    const { rows, cursor } = Schema.decodeUnknownSync(PageSchema)(
      await (
        await page.request.get(
          `/__inspector/events?channel=app.log&cursor=${c}`,
        )
      ).json(),
    );
    for (const { at, tag, payload } of rows)
      if (tag === "pay.step" && at >= since && payload.step) {
        t0 ??= at;
        steps[payload.step] ??= at - t0;
      }
    if (cursor === c) return steps;
    c = cursor;
  }
};

test("send to a contact from a long-lived wallet", async ({ bootAccount }) => {
  const { page } = await bootAccount("sender");
  const recipient = await bootAccount("recipient");
  await topUp(page, 5_000);
  await expect.poll(() => readBalanceSat(page)).toBe(5_000);
  const contactId = await addContactByNpub(page, recipient.identity.npub);
  const [funded] = await shardRows(page, "cashu", "cashuProof");
  const shardIndex = await page.evaluate(
    (h) => {
      if (!window.__linkyE2E) throw new Error("test hooks missing");
      return window.__linkyE2E.seedCashuHistory(h);
    },
    {
      mint: String(funded?.mint),
      keysetId: String(funded?.keysetId),
      sends: HISTORY,
    },
  );
  await relaunchApp(page, "/#wallet", async () => {});
  const proofRows = (await shardRows(page, "cashu", "cashuProof")).length;
  await throttleCpu(page, CPU);
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    await openRoute(page, `contact/${encodeURIComponent(contactId)}/pay`);
    await enterAmount(page, 21);
    const sent = page.getByRole("status").getByText("Sent", { exact: true });
    const tapAt = Date.now();
    await visible(page, "pay-send").click();
    await expect(sent).toBeVisible({ timeout: 120_000 });
    const tapToSentMs = Date.now() - tapAt;
    await expect(sent).toBeHidden({ timeout: 30_000 });
    await expect
      .poll(async () => (await stepsSince(page, tapAt))["message-ack"], {
        timeout: 30_000,
      })
      .toBeDefined();
    runs.push({ tapToSentMs, ...(await stepsSince(page, tapAt)) });
  }
  const summary = Object.fromEntries(
    (
      [
        "tapToSentMs",
        "swap-ok",
        "publish-ok",
        "payment-notice-publish",
      ] as const
    ).map((c) => [c, median(runs.map((r) => r[c] ?? NaN))]),
  );
  console.table(runs);
  await writeBenchResult(LABEL, {
    label: LABEL,
    historySends: HISTORY,
    proofRows,
    shardIndex,
    cpuThrottle: CPU,
    runs,
    median: summary,
  });
});
