import { test, expect, type Page } from "@playwright/test";
import { mnemonicToSeedSync } from "@scure/bip39";
import {
  createRowId,
  shardIndexes,
  shardOwnerId,
  upsertRow,
} from "./helpers/linkyHooks";
import {
  Bip39Seed,
  Receive,
  ReceiveDraft,
  runLinkshu,
} from "@linky-fit/linkshu";
import { Effect } from "effect";
import {
  fundToken,
  mintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";
import { buildCashuToken } from "@linky-fit/linky-core/testing/cashuToken";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates } from "./helpers/network";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import { openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { topUp } from "./helpers/wallet";

test("restored Cashu funds sync to an open second device without probing the mint", async ({
  browser,
}, testInfo) => {
  const identity = await createSeedIdentity();
  const devices = [];
  for (const label of ["restore", "synced"]) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: MOBILE_VIEWPORT,
    });
    const page = await context.newPage();
    const errors = watchAppErrors(page, label);
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await stubFiatRates(page);
    await openRoute(page, "wallet");
    await waitForNetworkReady(page);
    await expect.poll(() => readBalanceSat(page)).toBe(0);
    devices.push({ context, page, errors, label });
  }

  const [source, second] = devices;
  const secondDeviceRestores: string[] = [];
  second.page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/v1/restore") {
      secondDeviceRestores.push(request.url());
    }
  });
  try {
    const restoredAmount =
      await test.step("fund this seed outside both browser wallets", async () => {
        const token = await fundToken(32);
        const receipt = await runLinkshu(
          {
            bip39Seed: Bip39Seed.make(
              mnemonicToSeedSync(identity.cashuMnemonic),
            ),
          },
          Effect.gen(function* () {
            return yield* (yield* Receive).receive(
              new ReceiveDraft({ text: token }),
            );
          }),
        );
        expect(receipt.amount).toBe(31);
        expect(await readBalanceSat(source.page)).toBe(0);
        expect(await readBalanceSat(second.page)).toBe(0);
        return receipt.amount - 1;
      });

    await test.step("restore on one device and receive the same funds over Evolu on the other", async () => {
      await openRoute(source.page, "wallet/tokens");
      await source.page
        .getByRole("button", { name: "Look for missing tokens", exact: true })
        .click();
      await expect(
        source.page.getByText("Recovered 30 sat into fresh proofs.", {
          exact: true,
        }),
      ).toBeVisible({
        timeout: 60_000,
      });
      await openRoute(source.page, "wallet");
      for (const { page } of devices) {
        await expect(
          shown(page.getByTestId("wallet-review-token")),
        ).toContainText(`${restoredAmount} sat`);
        expect(await readBalanceSat(page)).toBe(0);
      }
      await shown(source.page.getByTestId("mint-quick-trust")).click();
      await expect.poll(() => readBalanceSat(source.page)).toBe(restoredAmount);
      await expect.poll(() => readBalanceSat(second.page)).toBe(restoredAmount);
    });

    const expectedBalance = restoredAmount + 64;
    await test.step("a top-up on one device reaches the other", async () => {
      await topUp(source.page, 64);
      for (const { page } of devices)
        await expect.poll(() => readBalanceSat(page)).toBe(expectedBalance);
    });

    await test.step("a label given on one device shows in the open history of the other", async () => {
      await openRoute(second.page, "wallet/history");
      await openRoute(source.page, "wallet/history");
      await shown(source.page.getByTestId("transaction-card")).first().click();
      await shown(source.page.getByTestId("payment-label")).click();
      await source.page.getByTestId("payment-label-input").fill("Savings");
      await source.page.getByTestId("payment-label-save").click();
      await expect(
        shown(second.page.getByTestId("payment-label-text")),
      ).toHaveText("Savings");
      for (const { page } of devices) await openRoute(page, "wallet");
    });

    await test.step("a receive whose row was never written shows once in the history of both", async () => {
      for (const { page } of devices) await openRoute(page, "wallet/history");
      const cards = (page: Page) =>
        page.getByTestId("transaction-card").filter({ visible: true });
      const listed = await cards(source.page).count();
      const now = Math.floor(Date.now() / 1000);
      await upsertRow(
        source.page,
        "cashuOperation",
        {
          id: await createRowId(source.page),
          kind: "receive",
          status: "done",
          mint: mintUrl,
          unit: "sat",
          amount: 4321,
          feePaid: 1,
          createdAtSec: now,
          receivedAtSec: now,
          tokenText: buildCashuToken({ amounts: [4321], memo: "Lunch" }),
        },
        await shardOwnerId(
          source.page,
          "cashu",
          Number((await shardIndexes(source.page)).cashu ?? 0),
        ),
      );
      for (const { page } of devices) {
        const row = cards(page).filter({ hasText: "Lunch" });
        await expect(row).toHaveCount(1);
        await expect(row).toContainText("4,320");
        await expect(cards(page)).toHaveCount(listed + 1);
      }
      await cards(second.page).filter({ hasText: "Lunch" }).click();
      await expect(
        shown(second.page.getByTestId("transaction-amount")),
      ).toContainText("4,320");
      for (const { page } of devices) await openRoute(page, "wallet");
    });

    await test.step("the other device receives after the synced topup without probing the mint", async () => {
      const token = await fundToken(16);
      await openRoute(second.page, "wallet/token/new");
      await shown(second.page.locator("textarea")).fill(token);
      await expect
        .poll(() => readBalanceSat(source.page))
        .toBe(expectedBalance + 15);
      expect(secondDeviceRestores).toEqual([]);
    });
    for (const device of devices) {
      await expectNoBootErrorPanel(device.page, device.label);
      device.errors.assertClean();
    }
  } finally {
    for (const device of devices) await device.context.close();
  }
});
