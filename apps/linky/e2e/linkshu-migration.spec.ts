/**
 * Linkshu storage migration: an upgrading device's wallet survives the cutover
 * (#307/#308).
 *
 * Seeds the legacy deterministic counter and paid but unclaimed top-up and
 * autoswap records of real dev-mint quotes before the first launch, and expects
 * linkshu's resume path to claim both quotes into the balance. The key formats
 * are covered by linkshuStorageMigration.web.test.ts.
 *
 * Needs the docker stack up — see playwright.config.ts.
 */
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import { mintUrl } from "../../../packages/linkshu/tests/integration/helpers";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { shown } from "./helpers/targets";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";

/** EXPO_PUBLIC_MAIN_MINT_URL baked into the e2e image (docker-compose.dev.yml). */
const MINT_URL = mintUrl;
const UNIT = "sat";

const PENDING_TOPUP_SAT = 53;
const PENDING_AUTOSWAP_SAT = 21;

const LEGACY_COUNTER_VALUE = "7";
const LEGACY_TOPUP_KEY = "linky.local.pendingTopupQuote.v1.legacyOwnerId";
const LEGACY_AUTOSWAP_KEY = "linky.local.pendingAutoswapClaim.v1.legacyOwnerId";

const linkshuKey = (record: string, quoteId: string) =>
  `linky.linkshu.value.linkshu.${record}.${[MINT_URL, quoteId].map(encodeURIComponent).join(".")}`;

interface MintKeysetEntry {
  readonly active?: unknown;
  readonly id?: unknown;
  readonly unit?: unknown;
}

const isMintKeysetEntry = (value: unknown): value is MintKeysetEntry =>
  typeof value === "object" && value !== null;

const fetchActiveSatKeysetId = async (
  request: APIRequestContext,
): Promise<string> => {
  const response = await request.get(`${MINT_URL}/v1/keysets`);
  expect(response.ok(), "dev mint must be reachable (docker stack up?)").toBe(
    true,
  );
  const body: unknown = await response.json();
  const keysets =
    typeof body === "object" && body !== null && "keysets" in body
      ? body.keysets
      : null;
  if (!Array.isArray(keysets)) throw new Error("unexpected /v1/keysets shape");
  for (const keyset of keysets.filter(isMintKeysetEntry)) {
    if (
      keyset.unit === UNIT &&
      keyset.active !== false &&
      typeof keyset.id === "string"
    ) {
      return keyset.id;
    }
  }
  throw new Error(`no active ${UNIT} keyset at ${MINT_URL}`);
};

const createMintQuote = async (
  request: APIRequestContext,
  amountSat: number,
): Promise<{ invoice: string; quoteId: string }> => {
  const response = await request.post(`${MINT_URL}/v1/mint/quote/bolt11`, {
    data: { amount: amountSat, unit: UNIT },
  });
  expect(response.ok(), "mint quote request").toBe(true);
  const body: unknown = await response.json();
  const invoice =
    typeof body === "object" && body !== null && "request" in body
      ? body.request
      : null;
  const quoteId =
    typeof body === "object" && body !== null && "quote" in body
      ? body.quote
      : null;
  if (typeof invoice !== "string" || !invoice.startsWith("ln")) {
    throw new Error("mint quote returned no bolt11 invoice");
  }
  if (typeof quoteId !== "string" || quoteId.length === 0) {
    throw new Error("mint quote returned no quote id");
  }
  return { invoice, quoteId };
};

const readStorage = (page: Page, key: string): Promise<string | null> =>
  page.evaluate((storageKey) => localStorage.getItem(storageKey), key);

test("legacy cashu storage migrates and the wallet keeps working", async ({
  browser,
  request,
}) => {
  const keysetId = await fetchActiveSatKeysetId(request);
  const identity = await createSeedIdentity();
  const context = await browser.newContext({
    // Playwright cannot intercept service-worker requests (src/sw.ts caches
    // cross-origin images), so the asset stubs below need SWs off.
    serviceWorkers: "block",
    viewport: { ...MOBILE_VIEWPORT },
  });
  const page = await context.newPage();
  const errors = watchAppErrors(page, "M");

  try {
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);

    // Real dev-mint quotes for the pending records; FakeWallet settles their
    // invoices by itself, so both are PAID but unclaimed — the exact state
    // the pre-fix migration stranded by deleting the records (the quote id
    // is the only claim handle; no outputs exist at the mint to restore).
    const pendingTopupQuote = await createMintQuote(request, PENDING_TOPUP_SAT);
    const pendingAutoswapQuote = await createMintQuote(
      request,
      PENDING_AUTOSWAP_SAT,
    );

    const legacyRecord = (
      quote: { invoice: string; quoteId: string },
      amount: number,
    ) => ({
      amount,
      createdAtMs: Date.now(),
      invoice: quote.invoice,
      mintUrl: MINT_URL,
      quote: quote.quoteId,
      unit: UNIT,
    });
    await page.addInitScript(
      (entries) => {
        // Only on the first load; a reload must not bring the legacy keys back.
        const sentinel = "linky.test.legacy-storage-seeded";
        if (sessionStorage.getItem(sentinel) === "1") return;
        sessionStorage.setItem(sentinel, "1");
        for (const [key, value] of Object.entries(entries))
          localStorage.setItem(key, value);
      },
      {
        [`linky.cashu.detCounter.v1:${[MINT_URL, UNIT, keysetId].map(encodeURIComponent).join(":")}`]:
          LEGACY_COUNTER_VALUE,
        [LEGACY_TOPUP_KEY]: JSON.stringify(
          legacyRecord(pendingTopupQuote, PENDING_TOPUP_SAT),
        ),
        [LEGACY_AUTOSWAP_KEY]: JSON.stringify([
          legacyRecord(pendingAutoswapQuote, PENDING_AUTOSWAP_SAT),
        ]),
      },
    );
    await page.goto("/#wallet");
    await waitForNetworkReady(page);

    await test.step("converted claims count toward the balance once the mint is trusted", async () => {
      const recovered = PENDING_TOPUP_SAT + PENDING_AUTOSWAP_SAT;
      await expect(
        shown(page.getByTestId("wallet-review-token")),
      ).toContainText(`${recovered} sat`, { timeout: 60_000 });
      expect(await readBalanceSat(page)).toBe(0);
      await shown(page.getByTestId("mint-quick-trust")).click();
      await expect
        .poll(() => readBalanceSat(page), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(recovered);

      // Claim completion retires both the legacy and the converted records.
      for (const key of [
        LEGACY_TOPUP_KEY,
        LEGACY_AUTOSWAP_KEY,
        linkshuKey("pendingTopup", pendingTopupQuote.quoteId),
        linkshuKey("pendingAutoswapClaim", pendingAutoswapQuote.quoteId),
      ])
        await expect
          .poll(() => readStorage(page, key), { timeout: 60_000 })
          .toBeNull();
    });

    await expectNoBootErrorPanel(page, "M");
    errors.assertClean();
  } finally {
    await context.close();
  }
});
