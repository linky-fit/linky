/**
 * Mint management: the move form opens with the whole balance, and an
 * explicit amount moves from the main mint to the target mint
 * after its fee estimate is shown. The unreachable target can be backed up
 * and removed without losing any of the source balance.
 *
 * Needs the docker stack up — see playwright.config.ts.
 */
import { newAccount, saveContact, visible } from "./helpers/expoAccounts";
import { readFile } from "node:fs/promises";
import { decodeTokenText } from "@linky-fit/linkshu";
import { expect, test, type Page } from "@playwright/test";
import {
  expectSingleLoad,
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { expectRoute, openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { topUp } from "./helpers/wallet";
import {
  fundToken,
  loadMintWallet,
  mintUrl,
  targetMintUrl,
  tokenOf,
} from "../../../packages/linkshu/tests/integration/helpers";

const SOURCE_MINT_URL = mintUrl;
const SOURCE_HOST = new URL(mintUrl).host;
const TARGET_HOST = new URL(targetMintUrl).host;
const FUNDING_SAT = 100;
const TARGET_TOKEN_SAT = 16;
const MOVE_SAT = 30;

const fundTargetToken = async (amountSat: number): Promise<string> => {
  const wallet = await loadMintWallet(targetMintUrl);
  const quote = await wallet.createMintQuoteBolt11(amountSat);
  const proofs = await wallet.mintProofsBolt11(amountSat, quote, undefined, {
    type: "random",
  });
  return tokenOf(proofs, targetMintUrl);
};

const readMintBalanceSat = async (page: Page, mintUrl: string) => {
  await openRoute(page, `advanced/mint/${encodeURIComponent(mintUrl)}`);
  const text = await shown(page.getByTestId("mint-balance")).innerText();
  return Number(text.replace(/[^0-9]/g, "") || "0");
};

test("funds move between mints, and removing one touches only its own", async ({
  browser,
}) => {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { ...MOBILE_VIEWPORT },
  });
  const page = await context.newPage();
  const errors = watchAppErrors(page, "A");
  await setBaseStorage(page);
  await setSeedLoginStorage(page, await createSeedIdentity());
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await page.goto("/#wallet");
  await waitForNetworkReady(page);
  await expectNoBootErrorPanel(page, "A");
  await expectSingleLoad(page, "A");

  await test.step("fund the local test mint", async () => {
    await topUp(page, FUNDING_SAT);
    await expect.poll(() => readBalanceSat(page)).toBe(FUNDING_SAT);
  });

  let sourceAfter = 0;
  let targetBefore = 0;
  await test.step("receive a token at the target mint", async () => {
    await openRoute(page, "wallet/token/new");
    await shown(page.locator("textarea")).fill(
      await fundTargetToken(TARGET_TOKEN_SAT),
    );
    await shown(page.getByTestId("mint-trust-receive")).click();
    // The import page moves to the token list once the receive settles.
    await expectRoute(page, "wallet/tokens");
    await expect
      .poll(() => readMintBalanceSat(page, targetMintUrl))
      .toBeGreaterThan(0);
    targetBefore = await readMintBalanceSat(page, targetMintUrl);
  });

  await test.step("estimate and move an explicit amount to the target mint", async () => {
    await openRoute(
      page,
      `advanced/mint/${encodeURIComponent(SOURCE_MINT_URL)}`,
    );
    await shown(page.getByTestId("mint-move-open")).click();
    const moveForm = shown(page.getByTestId("mint-move-form"));
    await expect(moveForm.getByTestId("amount-display")).toHaveText(
      new RegExp(`^${FUNDING_SAT}\\s*sat$`, "i"),
    );
    const targetMint = shown(page.getByLabel("To mint")).getByRole("button", {
      name: TARGET_HOST,
    });
    await targetMint.click();
    await expect(targetMint).toHaveAttribute("aria-pressed", "true");
    await shown(
      page.getByRole("button", { name: "Clear form", exact: true }),
    ).click();
    for (const digit of String(MOVE_SAT)) {
      await shown(
        page.getByRole("button", { exact: true, name: digit }),
      ).click();
    }
    await shown(
      page.getByRole("button", { name: "Estimate fees", exact: true }),
    ).click();

    const estimate = shown(page.getByLabel("Estimate fees", { exact: true }));
    await expect(estimate).toContainText("Leaves this mint (at most)");
    await expect(estimate).toContainText(`${MOVE_SAT} sat`);
    const totalText = await estimate
      .getByLabel("Leaves this mint (at most)", { exact: true })
      .innerText();
    const estimatedTotal = Number(totalText.replace(/[^0-9]/g, ""));
    expect(estimatedTotal).toBeGreaterThanOrEqual(MOVE_SAT);

    await shown(
      page.getByRole("button", { name: "Move", exact: true }),
    ).click();
    await expect
      .poll(() => readMintBalanceSat(page, targetMintUrl), { timeout: 60_000 })
      .toBe(targetBefore + MOVE_SAT);
    sourceAfter = await readMintBalanceSat(page, SOURCE_MINT_URL);
    expect(sourceAfter).toBeLessThanOrEqual(FUNDING_SAT - MOVE_SAT);
    expect(sourceAfter).toBeGreaterThanOrEqual(FUNDING_SAT - estimatedTotal);
  });

  await test.step("export, then remove only the unreachable mint across a reload", async () => {
    await context.route(`${targetMintUrl}/**`, (route) =>
      route.abort("connectionrefused"),
    );
    const amount = targetBefore + MOVE_SAT;
    expect(await readMintBalanceSat(page, targetMintUrl)).toBe(amount);
    const dialog = page.getByRole("dialog", {
      name: "Remove mint and balance",
    });
    await shown(page.getByRole("button", { name: "Export proofs" })).click();
    const download = page.waitForEvent("download");
    await page
      .getByRole("dialog", { name: "Export proofs" })
      .getByRole("button", { name: "Export proofs" })
      .click();
    const text = await readFile(await (await download).path(), "utf8");
    const token = decodeTokenText(text);
    expect(token?.mint).toBe(targetMintUrl);
    expect(token?.proofs.reduce((sum, proof) => sum + proof.amount, 0)).toBe(
      amount,
    );

    await shown(
      page.getByRole("button", { name: "Remove mint and balance" }),
    ).click();
    await expect(dialog).toContainText(TARGET_HOST);
    await expect(dialog).toContainText(`${amount} sat`);
    await dialog
      .getByRole("button", { name: "Remove mint and balance" })
      .click();
    await expectRoute(page, "advanced/mints");
    await page.reload();
    await expect(shown(page.getByTestId("mint-choice"))).toHaveCount(1);
    await expect(shown(page.getByTestId("mint-choice"))).toContainText(
      SOURCE_HOST,
    );
    await openRoute(page, "wallet");
    await expect.poll(() => readBalanceSat(page)).toBe(sourceAfter);
  });

  errors.assertClean();
  await context.close();
});

test("an unknown token is claimed once, stays separate across reloads and moves without trusting its issuer", async ({
  browser,
  page,
}) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await setBaseStorage(page);
  const identity = await createSeedIdentity();
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  const swaps: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/v1/swap")
      swaps.push(url.host);
  });
  const paste = async (text: string) => {
    await openRoute(page, "wallet/token/new");
    await shown(page.getByTestId("token-paste-input")).fill(text);
    await expect(shown(page.getByTestId("mint-trust-receive"))).toBeVisible();
  };
  await page.goto("/#wallet");
  await waitForNetworkReady(page);
  await paste(await fundTargetToken(64));
  await expect(
    page.getByRole("dialog").getByText(targetMintUrl, { exact: true }),
  ).toBeVisible();
  expect(swaps).toEqual([TARGET_HOST]);
  // A tap beside the sheet decides nothing: the payment still waits below.
  await page.mouse.click(MOBILE_VIEWPORT.width / 2, 20);
  await expect(page.getByRole("dialog")).toBeHidden();
  await openRoute(page, "wallet");
  await page.reload();
  await expect(page.getByTestId("wallet-review-token")).toBeVisible();
  expect(await readBalanceSat(page)).toBe(0);
  expect(swaps).toEqual([TARGET_HOST]);
  await openRoute(page, "advanced/mints");
  await shown(page.getByTestId("mint-choice"))
    .getByRole("button", { name: new RegExp(SOURCE_HOST) })
    .click();
  await shown(page.getByTestId("mint-trust")).click();
  await expect(shown(page.getByTestId("mint-set-default"))).toBeVisible();
  await openRoute(page, "advanced/mints");
  await expect(shown(page.getByText("Choose a default mint"))).toBeVisible();
  await shown(page.getByTestId("mint-review-token"))
    .getByTestId("review-payment")
    .click();
  await expect(page.getByTestId("mint-swap")).toContainText(SOURCE_HOST);
  await page.getByTestId("mint-swap").click();
  await expect(page.getByTestId("mint-swap")).toBeHidden({ timeout: 60000 });
  await expect.poll(() => readMintBalanceSat(page, mintUrl)).toBeGreaterThan(0);
  const arrives = await readMintBalanceSat(page, mintUrl);
  expect(arrives).toBeLessThan(64);
  await page.reload();
  await expect(shown(page.getByTestId("mint-balance"))).toContainText(
    `${arrives} sat`,
  );
  await test.step("the original payment shows its swap on another device", async () => {
    const other = await browser.newPage({
      viewport: MOBILE_VIEWPORT,
      serviceWorkers: "block",
    });
    try {
      await setBaseStorage(other);
      await setSeedLoginStorage(other, identity);
      await stubFiatRates(other);
      await stubThirdPartyAssets(other);
      await other.goto("/#wallet");
      await waitForNetworkReady(other);
      await openRoute(other, "wallet/history");
      const payment = shown(other.getByTestId("transaction-card"));
      await expect(payment).toHaveCount(1, { timeout: 60_000 });
      await payment.click();
      await expect(
        shown(other.getByText("Swapped to", { exact: true })),
      ).toBeVisible({ timeout: 60_000 });
      await expect(
        shown(other.getByText(TARGET_HOST, { exact: true })),
      ).toBeVisible();
      await expect(
        shown(other.getByText(SOURCE_HOST, { exact: true })),
      ).toBeVisible();
      await expect(
        shown(other.getByText(`${arrives} sat`, { exact: true })),
      ).toBeVisible();
      await expect(
        shown(other.getByText("Swap fee", { exact: true })),
      ).toBeVisible();
      await expect(
        shown(other.getByText("3 sat", { exact: true })),
      ).toBeVisible();
    } finally {
      await other.close();
    }
  });
  await openRoute(page, "advanced/mints");
  await shown(page.getByTestId("mint-choice"))
    .filter({ hasText: TARGET_HOST })
    .getByRole("button")
    .click();
  const automatic = shown(page.getByTestId("mint-auto-swap")).getByRole(
    "switch",
  );
  await expect(automatic).toBeChecked();
  await automatic.click();
  await expect(automatic).not.toBeChecked();
  await paste(await fundTargetToken(32));
});

test("a mint shared with contacts reaches them, and leaves once sharing is turned off", async ({
  browser,
}) => {
  const alice = await newAccount(browser, "Alice Mint");
  const bob = await newAccount(browser, "Bob Mint");
  try {
    await saveContact(alice.page, bob.npub);
    await saveContact(bob.page, alice.npub);
    await openRoute(alice.page, "advanced/mints/new");
    await visible(alice.page, "mint-url").fill(mintUrl);
    await visible(alice.page, "mint-add-submit").click();
    await expect(visible(alice.page, "mint-set-default")).toBeVisible();
    await openRoute(alice.page, "advanced/mints");
    const toggle = visible(alice.page, "mint-share").getByRole("switch");
    await expect(toggle).toBeChecked();
    await openRoute(bob.page, "advanced/mints");
    const contact = visible(bob.page, "mint-contacts");
    await expect(contact).toContainText("Alice Mint", { timeout: 30000 });
    await toggle.click();
    await expect(contact).toHaveCount(0, { timeout: 30000 });
  } finally {
    await alice.context.close();
    await bob.context.close();
  }
});

test("removing an untrusted mint also removes its automatic swap rule", async ({
  browser,
}) => {
  const { context, page } = await newAccount(browser, "Mint owner");
  try {
    await openRoute(page, "advanced/mints/new");
    await visible(page, "mint-url").fill(targetMintUrl);
    await visible(page, "mint-add-submit").click();
    await expect(visible(page, "mint-set-default")).toBeVisible();

    await openRoute(page, "advanced/mints");
    const issuer = visible(page, "mint-choice").filter({
      hasText: SOURCE_HOST,
    });
    await issuer.getByRole("button").click();
    const automatic = visible(page, "mint-auto-swap").getByRole("switch");
    await automatic.click();
    await expect(automatic).toBeChecked();
    await openRoute(page, "advanced/mints");
    await expect(issuer).toContainText(`→ ${TARGET_HOST}`);
    await issuer.getByRole("button").click();
    await page
      .getByRole("button", { name: "Remove mint", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Remove mint" });
    await expect(dialog).toContainText("automatic swap rules");
    await dialog.getByRole("button", { name: "Remove mint" }).click();
    await expectRoute(page, "advanced/mints");
    await expect(issuer).toHaveCount(0, { timeout: 5000 });
    await page.reload();
    await expect(visible(page, "mint-choice")).toHaveCount(1);
    await expect(visible(page, "mint-choice")).toContainText(TARGET_HOST);
    await openRoute(page, "wallet/token/new");
    await visible(page, "token-paste-input").fill(await fundToken(48));
    await expect(visible(page, "mint-trust-receive")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("a failed swap can be dismissed and restored on another device", async ({
  browser,
}) => {
  const identity = await createSeedIdentity();
  const openWallet = async () => {
    const page = await browser.newPage({
      viewport: MOBILE_VIEWPORT,
      serviceWorkers: "block",
    });
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);
    await page.goto("/#wallet");
    await waitForNetworkReady(page);
    return page;
  };
  const page = await openWallet();
  try {
    await openRoute(page, "advanced/mints/new");
    await visible(page, "mint-url").fill(mintUrl);
    await visible(page, "mint-add-submit").click();
    await expect(visible(page, "mint-set-default")).toBeVisible();
    await openRoute(page, "wallet/token/new");
    await visible(page, "token-paste-input").fill(await fundTargetToken(2));
    await expect(visible(page, "mint-swap")).toBeVisible();
    await expect(visible(page, "mint-dismiss-payment")).toHaveCount(0);
    await visible(page, "mint-swap").click();
    const sheet = page.getByRole("dialog");
    await expect(
      sheet.getByText("This token cannot cover the fees."),
    ).toBeVisible();
    await visible(page, "mint-dismiss-payment").click();
    await expect(sheet).toHaveCount(0);
    await openRoute(page, "wallet");
    await expect(visible(page, "wallet-review-token")).toHaveCount(0);
    expect(await readBalanceSat(page)).toBe(0);
    const other = await openWallet();
    try {
      await openRoute(other, "advanced/mints");
      const toggle = visible(other, "mint-show-dismissed").getByRole("switch");
      await expect(toggle).not.toBeChecked();
      await expect(visible(other, "mint-review-token")).toHaveCount(0);
      await expect(visible(other, "mint-restore-payment")).toHaveCount(0);
      await toggle.click();
      await expect(visible(other, "mint-dismissed-payment")).toContainText(
        "1 sat",
      );
      await expect(visible(other, "mint-dismissed-payment")).toContainText(
        TARGET_HOST,
      );
      await visible(other, "mint-restore-payment").click();
      await expect(visible(page, "wallet-review-token")).toContainText("1 sat");
      await expect(visible(other, "mint-review-token")).toHaveCount(1);
      await expect(toggle).toHaveCount(0);
      await visible(page, "review-payment").click();
      await expect(visible(page, "mint-swap")).toBeVisible();
      await expect(visible(page, "mint-dismiss-payment")).toBeVisible();
    } finally {
      await other.close();
    }
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    // The source has already replaced the token's proofs when it rejects the Lightning payment.
    await page.route(`${targetMintUrl}/v1/melt/bolt11`, (route) =>
      route.fulfill({
        status: 400,
        json: { code: 20003, detail: "unable to pay invoice" },
      }),
    );
    await openRoute(page, "wallet/token/new");
    await visible(page, "token-paste-input").fill(await fundTargetToken(64));
    await expect(visible(page, "mint-dismiss-payment")).toBeVisible();
    await visible(page, "mint-dismiss-payment").click();
    await expect(sheet).toHaveCount(0);
    await openRoute(page, "advanced/mints");
    await expect(visible(page, "mint-review-token")).toHaveCount(1, {
      timeout: 5000,
    });
    await expect(visible(page, "mint-review-token")).toContainText("1 sat");
    await visible(page, "mint-show-dismissed").getByRole("switch").click();
    await expect(visible(page, "mint-dismissed-payment")).toContainText(
      "62 sat",
    );
  } finally {
    await page.close();
  }
});
