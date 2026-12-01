import { test, expect, type Page } from "@playwright/test";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates } from "./helpers/network";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import { EVOLU_QUOTA_RELAY_URL, EVOLU_RELAY_URL } from "./helpers/stack";
import { onExpoBuild, openRoute, routeOf } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { topUp } from "./helpers/wallet";

test.use({ actionTimeout: 20_000 });

const recoveryRelay = EVOLU_RELAY_URL;

/** The available proofs' section; the Expo screen leaves it unlabelled, so its title names it. */
const availableProofs = (page: Page) =>
  onExpoBuild()
    ? shown(page.getByTestId("proof-section-title")).filter({
        hasText: "Available ·",
      })
    : page.getByLabel("Available", { exact: true });

// The recommended relay starts offline, so bringing it online adds capacity.
const addRecoveryRelay = async (page: Page): Promise<void> => {
  await openRoute(page, `evolu-server/${encodeURIComponent(recoveryRelay)}`);
  await expect(
    shown(
      page.getByRole("button", { name: "Clear Evolu storage", exact: true }),
    ),
  ).toHaveCount(0);
  await shown(
    page.getByRole("switch", { name: "Offline", exact: true }),
  ).click();
  const reloadNow = shown(
    page.getByRole("button", { name: "Reload now", exact: true }),
  );
  await expect(reloadNow).toBeVisible();
  // The Expo app's path survives the reload, so the wallet opens once it is done.
  if (onExpoBuild())
    await Promise.all([page.waitForEvent("load"), reloadNow.click()]);
  else await reloadNow.click();
  await openRoute(page, "wallet");
  await waitForNetworkReady(page);
};

test("adding a relay with capacity syncs quota-rejected token history and spent marks", async ({
  browser,
}, testInfo) => {
  const identity = await createSeedIdentity();
  const devices = [];
  for (const label of ["over quota", "stale device"]) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: MOBILE_VIEWPORT,
    });
    const page = await context.newPage();
    const errors = watchAppErrors(page, label);
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await page.addInitScript(
      ({ quotaRelay, offlineRelay }) => {
        const initialized = "linky.test.quota-relay-configured";
        if (sessionStorage.getItem(initialized) === "1") return;
        localStorage.setItem(
          "linky.evoluServers.user.v1",
          JSON.stringify([quotaRelay]),
        );
        localStorage.setItem(
          "linky.evoluServers.disabled.v1",
          JSON.stringify([offlineRelay]),
        );
        sessionStorage.setItem(initialized, "1");
      },
      { quotaRelay: EVOLU_QUOTA_RELAY_URL, offlineRelay: recoveryRelay },
    );
    await stubFiatRates(page);
    await page.goto("/#wallet");
    await waitForNetworkReady(page);
    devices.push({ context, page, errors, label });
  }
  const [source, second] = devices;
  const secondMintResponses: number[] = [];
  try {
    await topUp(source.page, 512);
    for (const device of devices) {
      await expect.poll(() => readBalanceSat(device.page)).toBe(512);
    }
    await openRoute(second.page, "wallet/tokens/proofs");
    await expect(availableProofs(second.page)).toContainText(
      "Available · 512 sat",
    );
    // Evolu syncs in a shared worker, which offline emulation misses; a
    // device with no open tab syncs nothing.
    await second.page.close();

    await test.step("new spends exceed the real relay quota and remain local", async () => {
      for (let index = 0; index < 12; index += 1) {
        await openRoute(source.page, "wallet/token/emit");
        await shown(
          source.page.getByRole("button", { name: "2", exact: true }),
        ).click();
        await shown(
          source.page.getByRole("button", { name: "Issue", exact: true }),
        ).click();
        if (onExpoBuild())
          await expect
            .poll(() => routeOf(source.page))
            .toMatch(/^wallet\/token\/[0-9a-f]{16}$/);
        else
          await expect(source.page).toHaveURL(
            /#wallet\/token\/(?!emit$)[A-Za-z0-9_-]+$/,
          );
      }
      await openRoute(source.page, "evolu-servers");
      await expect(shown(source.page.getByRole("alert"))).toContainText(
        "Sync storage limit reached",
      );
      await expect(
        shown(
          source.page.getByRole("button", {
            name: "Clear SQLite file",
            exact: true,
          }),
        ),
      ).toBeDisabled();
      await openRoute(source.page, "wallet");
      await expect.poll(() => readBalanceSat(source.page)).toBe(476);
    });

    await test.step("existing local history uploads to a new relay without a database reset", async () => {
      await addRecoveryRelay(source.page);
      second.page = await second.context.newPage();
      second.errors = watchAppErrors(second.page, second.label);
      // The stale device must learn the spends through Evolu, not the mint.
      await second.page.route("**/v1/checkstate", (route) =>
        route.abort("internetdisconnected"),
      );
      second.page.on("response", (response) => {
        if (new URL(response.url()).pathname === "/v1/checkstate")
          secondMintResponses.push(response.status());
      });
      await addRecoveryRelay(second.page);
      for (const device of devices) {
        await expect.poll(() => readBalanceSat(device.page)).toBe(476);
        await device.page.reload();
        await waitForNetworkReady(device.page);
        await expect.poll(() => readBalanceSat(device.page)).toBe(476);
      }
    });

    await test.step("the stale device receives the spent proofs through Evolu", async () => {
      await openRoute(second.page, "wallet/tokens/proofs");
      const available = availableProofs(second.page);
      await expect(available).toContainText("Available · 476 sat");
      expect(secondMintResponses).toEqual([]);
      for (const device of devices) {
        await expectNoBootErrorPanel(device.page, device.label);
        device.errors.assertClean();
      }
    });
  } finally {
    for (const device of devices) await device.context.close();
  }
});
