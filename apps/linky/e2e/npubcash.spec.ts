/**
 * The hosted lightning address against the stack's npubcash-server v3: the
 * first default mint chosen on Receive any amount shows its QR in place, a
 * payment arrives as a paid mint quote the wallet mints itself, and a new
 * default mint reaches the server.
 *
 * Needs the docker stack up — see playwright.config.ts.
 */
import { expect, test } from "@playwright/test";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import { visible } from "./helpers/expoAccounts";
import { watchAppErrors } from "./helpers/diagnostics";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { fetchUserInfo, payLightningAddress } from "./helpers/npubCash";
import { gotoRoute, routeOf } from "./helpers/routes";
import {
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

const RECEIVED_SAT = 300;

test("a payment to the address is minted from its quote, and a new default mint reaches the server", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const identity = await createSeedIdentity();
  const errors = watchAppErrors(page, "owner");
  await setBaseStorage(page);
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await gotoRoute(page, "wallet");
  await waitForNetworkReady(page);

  await visible(page, "wallet-receive").click();
  await visible(page, "topup-no-amount").click();
  await visible(page, "mint-url").fill(mintUrl);
  await visible(page, "mint-add-submit").click();
  await expect(visible(page, "topup-address-qr")).toBeVisible();
  await gotoRoute(page, "wallet");
  await payLightningAddress(identity.npub, RECEIVED_SAT);
  // The claim poll lists the server's quotes every 30 s.
  await expect
    .poll(() => readBalanceSat(page), { timeout: 60_000 })
    .toBe(RECEIVED_SAT);

  await gotoRoute(page, "advanced/mints/new");
  // A bare host would get https:// prepended, which the local mint does not serve.
  await page.getByLabel("Mint URL").fill(targetMintUrl);
  await page.getByTestId("mint-add-submit").click();
  await page.getByTestId("mint-set-default").click();
  await expect(page.getByTestId("mint-detail-badges")).toContainText("Default");
  await expect.poll(() => routeOf(page)).toMatch(/^advanced\/mint\//);
  expect((await fetchUserInfo(identity.nsec)).mintUrl).toBe(targetMintUrl);
  errors.assertClean();
});
