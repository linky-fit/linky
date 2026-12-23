/**
 * Two devices of one wallet receive the same token.
 *
 * The mint lets one of them swap it. The other is told the token is spent,
 * waits briefly for the first device's receive to sync, and then shows the
 * success check instead of an error. A token somebody else redeemed gets a
 * neutral notice and no success.
 *
 * Needs the docker stack up — see playwright.config.ts.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import {
  createSeedIdentity,
  setSeedLoginStorage,
  type SeedIdentity,
} from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { expectRoute, openRoute } from "./helpers/routes";
import {
  holdEvoluRelay,
  startDelayableEvoluRelay,
  type DelayableEvoluRelay,
} from "./helpers/evoluRelay";
import { shown } from "./helpers/targets";
import {
  claimExternally,
  fundToken,
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";

const TOKEN_SAT = 21;

const openDevice = async (
  browser: Browser,
  identity: SeedIdentity,
  label: string,
  relay?: DelayableEvoluRelay,
) => {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { ...MOBILE_VIEWPORT },
  });
  const page = await context.newPage();
  const errors = watchAppErrors(page, label);
  await setBaseStorage(page);
  if (relay) await holdEvoluRelay(page, relay);
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await page.goto("/#wallet");
  await waitForNetworkReady(page);
  await expect.poll(() => readBalanceSat(page)).toBe(0);
  return { context, page, errors };
};

const receivedBanner = (page: Page) =>
  shown(page.getByText("Received", { exact: true }));

const pasteToken = async (page: Page, token: string) => {
  await openRoute(page, "wallet/token/new");
  await shown(page.locator("textarea")).fill(token);
};

test("a token another device of the wallet received first ends in the success check, one somebody else redeemed in a neutral notice", async ({
  browser,
}, testInfo) => {
  const identity = await createSeedIdentity();
  const winner = await openDevice(browser, identity, "winner");
  const relay = await startDelayableEvoluRelay();
  const loser = await openDevice(browser, identity, "loser", relay);
  const failure = shown(
    loser.page.getByText("Linky couldn't receive this token"),
  );

  try {
    const received =
      await test.step("the first device receives the token while the second has not synced", async () => {
        const token = await fundToken(TOKEN_SAT);
        relay.hold();
        await pasteToken(winner.page, token);
        await winner.page.getByTestId("mint-trust-receive").click();
        await expectRoute(winner.page, "wallet/tokens");
        await openRoute(winner.page, "wallet");
        await expect.poll(() => readBalanceSat(winner.page)).toBeGreaterThan(0);
        expect(await readBalanceSat(loser.page)).toBe(0);
        return { token, amount: await readBalanceSat(winner.page) };
      });

    await test.step("the second device waits for the sync and confirms without an error", async () => {
      await pasteToken(loser.page, received.token);
      await expect(
        shown(loser.page.getByText("Checking your other devices…")),
      ).toBeVisible();
      await testInfo.attach("checking", {
        body: await loser.page.screenshot(),
        contentType: "image/png",
      });
      relay.release();
      await expect(receivedBanner(loser.page)).toBeVisible();
      await testInfo.attach("confirmed", {
        body: await loser.page.screenshot(),
        contentType: "image/png",
      });
      await expect(failure).toHaveCount(0);
      await openRoute(loser.page, "wallet");
      await expect.poll(() => readBalanceSat(loser.page)).toBe(received.amount);
      expect(await readBalanceSat(winner.page)).toBe(received.amount);
    });

    await test.step("a token redeemed outside the wallet gets a neutral notice and no success", async () => {
      const token = await fundToken(TOKEN_SAT);
      await claimExternally(token);
      await pasteToken(loser.page, token);
      await expect(
        shown(loser.page.getByText("Checking your other devices…")),
      ).toBeVisible();
      await expect(
        shown(loser.page.getByText("This token was already redeemed.")),
      ).toBeVisible();
      await testInfo.attach("unconfirmed", {
        body: await loser.page.screenshot(),
        contentType: "image/png",
      });
      await expect(receivedBanner(loser.page)).toHaveCount(0);
      await expect(failure).toHaveCount(0);
      await openRoute(loser.page, "wallet");
      expect(await readBalanceSat(loser.page)).toBe(received.amount);
    });

    for (const device of [winner, loser]) {
      await expectNoBootErrorPanel(device.page);
      device.errors.assertClean();
    }
  } finally {
    await winner.context.close();
    await loser.context.close();
    await relay.close();
  }
});

test("two simultaneous receives with a synced swap rule pay just one invoice", async ({
  browser,
}) => {
  const identity = await createSeedIdentity();
  const devices = await Promise.all(
    ["first", "second"].map((label) => openDevice(browser, identity, label)),
  );
  const [first, second] = devices;
  const gate = Promise.withResolvers<void>();
  try {
    await pasteToken(first.page, await fundToken(96, targetMintUrl));
    const sheet = first.page.getByRole("dialog");
    await sheet.getByTestId("mint-select").click();
    await sheet.getByTestId("mint-url").fill(mintUrl);
    await sheet.getByTestId("mint-add-submit").click();
    await expect(sheet).toHaveCount(0, { timeout: 60_000 });
    await openRoute(first.page, "wallet");
    await expect.poll(() => readBalanceSat(first.page)).toBeGreaterThan(0);
    const before = await readBalanceSat(first.page);
    await expect.poll(() => readBalanceSat(second.page)).toBe(before);
    await openRoute(
      second.page,
      `advanced/mint/${encodeURIComponent(targetMintUrl)}`,
    );
    await expect(
      shown(second.page.getByTestId("mint-auto-swap")).getByRole("switch"),
    ).toBeChecked();

    const token = await fundToken(48, targetMintUrl);
    let payments = 0;
    let meltAnswered: Promise<void> = Promise.resolve();
    const submitted = new Set<Page>();
    for (const { page } of devices) {
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          request.url() === `${targetMintUrl}/v1/melt/bolt11`
        )
          payments++;
      });
      // One melt request at a time: asked about a payment it is still making, the FakeWallet mint calls it settled without its 1 sat Lightning fee and returns that as extra change.
      await page.route(`${targetMintUrl}/v1/melt/**`, async (route) => {
        meltAnswered = meltAnswered
          .then(async () => {
            await route.continue();
            await route.request().response();
          })
          // The test ends with a request still open.
          .catch(() => {});
        await meltAnswered;
      });
      await page.route(
        `${targetMintUrl}/v1/swap`,
        async (route) => {
          submitted.add(page);
          await gate.promise;
          await route.continue();
        },
        { times: 1 },
      );
    }
    await Promise.all(devices.map(({ page }) => pasteToken(page, token)));
    await expect.poll(() => submitted.size).toBe(2);
    gate.resolve();
    await expect.poll(() => payments, { timeout: 60_000 }).toBe(1);
    const balances = [];
    for (const { page, errors } of devices) {
      await openRoute(page, "wallet");
      await expect
        .poll(() => readBalanceSat(page), { timeout: 60_000 })
        .toBeGreaterThan(before);
      balances.push(await readBalanceSat(page));
      await openRoute(page, "wallet/history");
      const rows = shown(page.getByTestId("transaction-card"));
      await expect(rows).toHaveCount(2);
      await rows.filter({ hasText: "47 sat" }).click();
      await expect(
        shown(page.getByText("Swapped to", { exact: true })),
      ).toBeVisible();
      await expect(
        shown(page.getByText("Swap fee", { exact: true })),
      ).toBeVisible();
      await expect(
        shown(page.getByText("3 sat", { exact: true })),
      ).toBeVisible();
      await expectNoBootErrorPanel(page);
      errors.assertClean();
    }
    expect(balances[0]).toBe(balances[1]);
    expect(payments).toBe(1);
  } finally {
    gate.resolve();
    await Promise.all(devices.map(({ context }) => context.close()));
  }
});
