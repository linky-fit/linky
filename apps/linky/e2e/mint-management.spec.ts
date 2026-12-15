/**
 * Mint management: the "Allow test mints" switch hides the local FakeWallet
 * mint's funds without touching them, the move form opens with the whole
 * balance, and an explicit amount moves from the main mint to the target mint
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
import { publishMintRating } from "./helpers/relay";
import { expectRoute, openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
import { topUp } from "./helpers/wallet";
import {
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
  const text = await shown(
    page.getByLabel("Balance", { exact: true }),
  ).innerText();
  return Number(text.replace(/[^0-9]/g, "") || "0");
};

const setAllowTestMints = async (page: Page, allow: boolean) => {
  await openRoute(page, "settings");
  const toggle = shown(page.getByRole("switch", { name: "Allow test mints" }));
  await expect(toggle).toBeChecked({ checked: !allow });
  // The switch follows the synced setting, so it flips once the write lands.
  await toggle.click();
  await expect(toggle).toBeChecked({ checked: allow });
};

test("test mints can be hidden and funds move between mints", async ({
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
    await expect(page.locator('[aria-live="assertive"]')).toHaveCount(0);
  });

  await test.step("turning test mints off hides their funds and the mint", async () => {
    await setAllowTestMints(page, false);
    await openRoute(page, "wallet");
    await expect.poll(() => readBalanceSat(page)).toBe(0);
    await openRoute(page, "advanced/mints");
    await expect(
      shown(page.getByRole("button", { name: SOURCE_HOST })),
    ).toHaveCount(0);
  });

  await test.step("turning them back on reveals the untouched funds", async () => {
    await setAllowTestMints(page, true);
    await openRoute(page, "wallet");
    await expect.poll(() => readBalanceSat(page)).toBe(FUNDING_SAT);
    await openRoute(page, "advanced/mints");
    await expect(
      shown(
        page.getByRole("button", { name: new RegExp(`^${SOURCE_HOST}\\b`) }),
      ),
    ).toHaveAttribute("aria-pressed", "true");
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

  await test.step("receiving does not opt a mint into payment requests", async () => {
    await openRoute(page, `advanced/mint/${encodeURIComponent(targetMintUrl)}`);
    const toggle = shown(page.getByTestId("mint-accept-requests")).getByRole(
      "switch",
    );
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await openRoute(page, "wallet");
    await openRoute(page, `advanced/mint/${encodeURIComponent(targetMintUrl)}`);
    await expect(toggle).toBeChecked();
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
    await expect(moveForm).toContainText(`Maximum ${FUNDING_SAT} sat`);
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

    const remove = shown(
      page.getByRole("button", { name: "Remove mint and balance" }),
    );
    await remove.click();
    await expect(dialog).toContainText(TARGET_HOST);
    await expect(dialog).toContainText(`${amount} sat`);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(shown(page.getByTestId("mint-balance"))).toContainText(
      `${amount} sat`,
    );
    await remove.click();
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

test("an unknown token waits across reloads and moves only once without trusting its issuer", async ({
  page,
}, testInfo) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await setBaseStorage(page);
  await setSeedLoginStorage(page, await createSeedIdentity());
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  const swaps: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/v1/swap")
      swaps.push(url.host);
  });
  const capture = async (name: string) =>
    testInfo.attach(name, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  const paste = async (text: string) => {
    await openRoute(page, "wallet/token/new");
    await shown(page.getByTestId("token-paste-input")).fill(text);
    await expect(shown(page.getByTestId("mint-trust-receive"))).toBeVisible();
  };
  await page.goto("/#wallet");
  await waitForNetworkReady(page);
  await publishMintRating(targetMintUrl, 4, "announcement");
  await publishMintRating("https://ratings.example/issuer", 3, "url");
  await openRoute(page, "advanced/mints");
  await expect(shown(page.getByTestId("mint-share"))).toBeVisible();
  await expect(
    shown(page.getByRole("heading", { name: "Trusted mints", exact: true })),
  ).toHaveCount(0);
  await capture("no-default");

  await shown(page.getByTestId("mint-explore")).click();
  const input = shown(page.getByTestId("mint-url"));
  await input.fill("ratings.ex");
  await expect(shown(page.getByTestId("mint-discovery-row"))).toContainText(
    "ratings.example/issuer",
  );
  await input.clear();
  const issuer = shown(page.getByTestId("mint-discovery-row")).filter({
    hasText: targetMintUrl,
  });
  await expect(issuer).toContainText("4.0 / 5");
  await issuer.click();
  await expect(input).toHaveValue(targetMintUrl);
  await expect(shown(page.getByText(/Latest rating/))).toBeVisible();
  await expect(shown(page.getByTestId("mint-add-submit"))).toBeVisible();
  await paste(await fundTargetToken(64));
  await expect(
    page.getByRole("dialog").getByText(targetMintUrl, { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("mint-receive-once")).toHaveCount(0);
  await expect(
    page.getByRole("dialog").getByTestId("mint-stars"),
  ).toContainText("4.0 / 5");
  await capture("unknown-issuer");
  await page.getByTestId("mint-decline").click();
  const options = page.getByRole("dialog");
  await expect(options.getByTestId("mint-url")).toBeVisible();
  await expect(
    options
      .getByTestId("mint-discovery-row")
      .filter({ hasText: targetMintUrl }),
  ).toHaveCount(0);
  await options.getByTestId("mint-later").click();
  await openRoute(page, "wallet");
  await page.reload();
  await expect(page.getByTestId("wallet-review-token")).toBeVisible();
  expect(await readBalanceSat(page)).toBe(0);
  expect(swaps).toEqual([]);
  await openRoute(page, "advanced/mints");
  await shown(page.getByTestId("mint-choice"))
    .getByRole("button", { name: new RegExp(SOURCE_HOST) })
    .click();
  await shown(page.getByTestId("mint-trust")).click();
  await expect(shown(page.getByTestId("mint-set-default"))).toBeVisible();
  await openRoute(page, "advanced/mints");
  await expect(shown(page.getByText("Choose a default mint"))).toBeVisible();
  await capture("trusted-and-waiting");
  await shown(page.getByTestId("mint-review-token")).click();
  await page.getByTestId("mint-decline").click();
  await expect(page.getByTestId("mint-receive-once")).toBeVisible();
  await capture("choose-receive");
  await page.getByTestId("mint-receive-once").click();
  await expect(page.getByTestId("mint-once-confirm")).toBeVisible();
  await capture("review-fees");
  expect(swaps).toEqual([TARGET_HOST]);
  const arrives = Number(
    (
      await shown(
        page.getByLabel("Arrives at the target mint", { exact: true }),
      ).innerText()
    ).replace(/[^0-9]/g, ""),
  );
  expect(arrives).toBeGreaterThan(0);
  expect(arrives).toBeLessThan(64);
  await page.getByTestId("mint-once-confirm").click();
  await expect(page.getByTestId("mint-once-confirm")).toBeHidden();
  await expect.poll(() => readMintBalanceSat(page, mintUrl)).toBe(arrives);
  await paste(await fundTargetToken(32));
  await expect(page.getByTestId("mint-receive-once")).toHaveCount(0);
  await page.getByTestId("mint-trust-receive").click();
  await expectRoute(page, "wallet/tokens");
  await openRoute(page, "wallet/token/new");
  await shown(page.getByTestId("token-paste-input")).fill(
    await fundTargetToken(16),
  );
  await expectRoute(page, "wallet/tokens");
});

test("a contact shares and withdraws a trusted mint, and declining an issuer lets me choose that contact’s mint", async ({
  browser,
}) => {
  const alice = await newAccount(browser, "Alice");
  const bob = await newAccount(browser, "Bob");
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
    const page = bob.page;
    await openRoute(page, "advanced/mints");
    const contact = visible(page, "mint-contacts");
    await expect(contact).toContainText("Alice", { timeout: 30000 });
    await openRoute(page, "wallet/token/new");
    await visible(page, "token-paste-input").fill(await fundTargetToken(64));
    const sheet = page.getByRole("dialog");
    await sheet.getByTestId("mint-decline").click();
    const first = sheet.getByTestId("mint-discovery-row").first();
    await expect(first).toContainText("Alice");
    await first.click();
    await expect(sheet.getByTestId("mint-url")).toHaveValue(mintUrl);
    await expect(
      sheet.getByText("This will be your default mint."),
    ).toBeVisible();
    await sheet.getByTestId("mint-add-submit").click();
    await expect(sheet.getByTestId("mint-receive-once")).toBeVisible();
    await sheet.getByTestId("mint-later").click();
    await openRoute(page, "wallet");
    expect(await readBalanceSat(page)).toBe(0);
    await openRoute(page, "advanced/mints");
    await expect(visible(page, "mint-review-token")).toContainText("64 sat");
    await expect(
      visible(page, "mint-choice").filter({ hasText: SOURCE_HOST }),
    ).toContainText("Default");
    await expect(contact).toContainText("Alice");
    await toggle.click();
    await expect(contact).toHaveCount(0, { timeout: 30000 });
    await alice.page.reload();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(contact).toContainText("Alice", { timeout: 30000 });
  } finally {
    await alice.context.close();
    await bob.context.close();
  }
});
