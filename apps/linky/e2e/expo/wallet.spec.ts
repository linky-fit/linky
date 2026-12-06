// The Expo web wallet on the local stack: a topup from the local mint reaches
// the balance and the history, also across a reload while its invoice waits;
// an invoice of the second mint is paid once despite a double tap, a failing
// payment leaves the balance alone, a lightning address and the npub.cash
// address work, and a payment cut off by a reload is settled on the next launch.
// A token issued once despite a double tap is received by pasting it in a
// second account and then shows as claimed; the second mint added becomes the
// default without moving funds, a double-tapped move between mints moves once,
// and a contact is paid by a token.
// The FakeWallet mints settle their own invoices after a few seconds whoever
// pays them, so a quote's state only paces the steps; the balance is the proof,
// and for the payment cut off by a reload, its persisted melt.
import {
  expect,
  test,
  type Browser,
  type Page,
  type Route,
} from "@playwright/test";
import { Schema } from "effect";
import {
  mintUrl,
  targetMintUrl,
} from "../../../../packages/linkshu/tests/integration/helpers";
import {
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
} from "../helpers/appState";
import { watchAppErrors } from "../helpers/diagnostics";
import { createSeedIdentity, setSeedLoginStorage } from "../helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "../helpers/network";
import { payLightningAddress } from "../helpers/npubCash";
import { expectRoute, gotoRoute, routeOf } from "../helpers/routes";

test.use({ serviceWorkers: "block", viewport: MOBILE_VIEWPORT });

const ADDRESS_HOST = "pay.test";
const MintQuote = Schema.Struct({
  quote: Schema.String,
  request: Schema.String,
});
const QuoteState = Schema.Struct({ state: Schema.String });
const MeltRequest = Schema.Struct({ quote: Schema.String });
const Melts = Schema.Array(
  Schema.Struct({
    status: Schema.String,
    quoteId: Schema.NullOr(Schema.String),
    heldProofs: Schema.Number,
  }),
);

const visible = (page: Page, testId: string) =>
  page.locator(`[data-testid=${testId}]:visible`);

const quoteAt = async (mint: string, sats: number) =>
  Schema.decodeUnknownSync(MintQuote)(
    await (
      await fetch(`${mint}/v1/mint/quote/bolt11`, {
        body: JSON.stringify({ amount: sats, unit: "sat" }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      })
    ).json(),
  );

const quoteStateAt = async (
  mint: string,
  kind: "mint" | "melt",
  quote: string,
) =>
  Schema.decodeUnknownSync(QuoteState)(
    await (await fetch(`${mint}/v1/${kind}/quote/bolt11/${quote}`)).json(),
  ).state;

const quoteState = (mint: string, quote: string) =>
  quoteStateAt(mint, "mint", quote);

/** The persisted melts, from the Expo build's e2e hooks. */
const readMelts = async (page: Page) =>
  Schema.decodeUnknownSync(Melts)(
    await page.evaluate(() => {
      const hooks: unknown = Reflect.get(window, "__linkyE2E");
      const read: unknown =
        typeof hooks === "object" && hooks !== null
          ? Reflect.get(hooks, "melts")
          : null;
      return typeof read === "function" ? read() : null;
    }),
  );

/** How many persisted melts are pending or paid, and the proofs they hold. */
const meltSummary = async (page: Page) => {
  const melts = await readMelts(page);
  return {
    held: melts.reduce((sum, { heldProofs }) => sum + heldProofs, 0),
    paid: melts.filter(({ status }) => status === "paid").length,
    pending: melts.filter(({ status }) => status === "pending").length,
  };
};

const openWallet = async (page: Page) => {
  await page.goto("/");
  await expectRoute(page, "wallet");
  await expect(page.getByLabel("Available balance")).toBeVisible({
    timeout: 60_000,
  });
};

const typeAmount = async (page: Page, sats: number) => {
  for (const digit of String(sats))
    await page.getByRole("button", { exact: true, name: digit }).click();
};

/** Starts a topup and waits for the mint quote, which the FakeWallet mint pays on its own a few seconds later. */
const startTopup = async (page: Page, sats: number) => {
  await visible(page, "wallet-receive").click();
  await expectRoute(page, "wallet/topup");
  await typeAmount(page, sats);
  const quoteCreated = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/v1/mint/quote/bolt11",
    { timeout: 60_000 },
  );
  await visible(page, "topup-show-invoice").click();
  await expectRoute(page, "wallet/topup/invoice");
  await quoteCreated;
};

const sendText = async (page: Page, text: string) => {
  // Send opens the scanner, which offers typing the payment instead.
  await visible(page, "wallet-send").click();
  await visible(page, "scan-manual-pay").click();
  await expectRoute(page, "wallet/pay");
  await visible(page, "manual-pay-input").fill(text);
  await visible(page, "manual-pay-continue").click();
};

test("the wallet tops up, pays invoices and addresses once, and settles what a reload cut off", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const identity = await createSeedIdentity();
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: MOBILE_VIEWPORT,
  });
  const invoiced: string[] = [];
  await context.route(`https://${ADDRESS_HOST}/**`, async (route) => {
    const headers = { "Access-Control-Allow-Origin": "*" };
    const url = new URL(route.request().url());
    const user = url.pathname.match(/^\/\.well-known\/lnurlp\/([^/]+)$/)?.[1];
    if (user) {
      await route.fulfill({
        headers,
        json: {
          callback: `https://${ADDRESS_HOST}/lnurlp/${user}/callback`,
          maxSendable: 1_000_000,
          metadata: JSON.stringify([["text/plain", `Pay ${user}`]]),
          minSendable: 1_000,
          tag: "payRequest",
        },
      });
      return;
    }
    const callback = url.pathname.match(/^\/lnurlp\/([^/]+)\/callback$/)?.[1];
    if (callback) {
      const amount = Number(url.searchParams.get("amount")) / 1000;
      invoiced.push(callback);
      const quote = await quoteAt(targetMintUrl, amount);
      await route.fulfill({ headers, json: { pr: quote.request, routes: [] } });
      return;
    }
    await route.fulfill({ headers, status: 404, body: "" });
  });
  const page = await context.newPage();
  const errors = watchAppErrors(page, "expo-wallet");
  await setBaseStorage(page);
  await setSeedLoginStorage(page, identity);
  // Copies land in session storage, where the token step reads them back.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) =>
          sessionStorage.setItem("test.clipboard", text),
      },
    }),
  );
  // Invoices up to 100 sat pay at once, larger ones ask first, as the setting allows.
  await page.addInitScript(() =>
    localStorage.setItem("linky.lightning_invoice_auto_pay_limit", "100"),
  );
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);

  try {
    await openWallet(page);
    expect(await readBalanceSat(page)).toBe(0);

    await test.step("a topup from the local mint reaches the balance and the history", async () => {
      await startTopup(page, 2000);
      await expectRoute(page, "wallet");
      await expect.poll(() => readBalanceSat(page)).toBe(2000);
      await visible(page, "wallet-history-button").click();
      await expectRoute(page, "wallet/history");
      await expect(visible(page, "transaction-card")).toHaveCount(1);
      await visible(page, "transaction-card").click();
      await expect(visible(page, "transaction-amount")).toHaveText(/2.?000/);
      await page.goto("/");
    });

    await test.step("a topup whose invoice was open when the page reloaded arrives on the next launch", async () => {
      await openWallet(page);
      await startTopup(page, 300);
      await page.reload();
      await expectRoute(page, "wallet/topup");
      await page.goto("/");
      await expect.poll(() => readBalanceSat(page)).toBe(2300);
    });

    let balance = 2300;
    await test.step("an invoice of the second mint under the auto-pay limit is paid at once", async () => {
      const quote = await quoteAt(targetMintUrl, 21);
      const { paid } = await meltSummary(page);
      await sendText(page, quote.request);
      await expectRoute(page, "wallet");
      await expect
        .poll(() => quoteState(targetMintUrl, quote.quote))
        .toBe("PAID");
      // The next step starts from this balance, so it is read once the melt settled, its change included.
      await expect
        .poll(() => meltSummary(page))
        .toEqual({ held: 0, paid: paid + 1, pending: 0 });
      await expect.poll(() => readBalanceSat(page)).toBeLessThan(balance - 20);
      balance = await readBalanceSat(page);
    });

    await test.step("a larger invoice asks first, and a double tap on confirm pays it once", async () => {
      const quote = await quoteAt(targetMintUrl, 500);
      const { paid } = await meltSummary(page);
      await sendText(page, quote.request);
      const confirm = visible(page, "payment-confirm");
      await expect(confirm).toBeEnabled();
      await confirm.dblclick();
      await expect
        .poll(() => quoteState(targetMintUrl, quote.quote))
        .toBe("PAID");
      await expectRoute(page, "wallet");
      await expect
        .poll(() => meltSummary(page))
        .toEqual({ held: 0, paid: paid + 1, pending: 0 });
      await expect.poll(() => readBalanceSat(page)).toBeLessThan(balance - 499);
      const after = await readBalanceSat(page);
      // A second melt would have taken another 500.
      expect(after).toBeGreaterThan(balance - 1000);
      balance = after;
    });

    await test.step("an invoice that cannot be paid fails and leaves the balance alone", async () => {
      const quote = await quoteAt(targetMintUrl, 50);
      const { paid } = await meltSummary(page);
      // The second mint pays its own quote request back to nobody: pay it once, then again.
      await sendText(page, quote.request);
      await expect
        .poll(() => quoteState(targetMintUrl, quote.quote))
        .toBe("PAID");
      await expectRoute(page, "wallet");
      // The balance is read once the melt settled, its fee reserve's change included.
      await expect
        .poll(() => meltSummary(page))
        .toEqual({ held: 0, paid: paid + 1, pending: 0 });
      await expect.poll(() => readBalanceSat(page)).toBeLessThan(balance - 49);
      balance = await readBalanceSat(page);
      await sendText(page, quote.request);
      await expect(
        page.getByText(/Payment failed|already paid/i),
      ).toBeVisible();
      await page.goto("/");
      await expect.poll(() => readBalanceSat(page)).toBe(balance);
    });

    await test.step("a lightning address is paid within its limits", async () => {
      const { paid } = await meltSummary(page);
      await sendText(page, `bob@${ADDRESS_HOST}`);
      await expectRoute(page, "payln");
      await expect(visible(page, "ln-address-pay-target")).toHaveText(
        `bob@${ADDRESS_HOST}`,
      );
      await typeAmount(page, 40);
      await visible(page, "pay-send").click();
      await expect.poll(() => invoiced).toEqual(["bob"]);
      await expectRoute(page, "wallet");
      // The next step counts paid melts from here, so this one has to have settled.
      await expect
        .poll(() => meltSummary(page))
        .toEqual({ held: 0, paid: paid + 1, pending: 0 });
      await expect.poll(() => readBalanceSat(page)).toBeLessThan(balance - 39);
      balance = await readBalanceSat(page);
    });

    await test.step("a payment cut off by a reload is settled on the next launch, once", async () => {
      const { paid } = await meltSummary(page);
      const quote = await quoteAt(targetMintUrl, 30);
      // The melt reaches the mint, which pays it, but its answer never reaches the page.
      let meltMint = "";
      let meltQuote = "";
      let mintAnswered = () => {};
      const answered = new Promise<void>((resolve) => (mintAnswered = resolve));
      const meltRoute = "**/v1/melt/bolt11";
      const withholdAnswer = async (route: Route) => {
        meltMint = new URL(route.request().url()).origin;
        meltQuote = Schema.decodeUnknownSync(MeltRequest)(
          route.request().postDataJSON(),
        ).quote;
        await route.fetch();
        mintAnswered();
      };
      await page.route(meltRoute, withholdAnswer);
      await sendText(page, quote.request);
      // linkshu persists the melt and holds its inputs before the request goes out.
      await expect
        .poll(async () => {
          const { held, pending } = await meltSummary(page);
          return pending === 1 && held > 0;
        })
        .toBe(true);
      await answered;
      await page.unroute(meltRoute, withholdAnswer);
      await page.reload();
      await expectRoute(page, "wallet/pay");
      await openWallet(page);
      // Only the recovery settles the melt and releases its inputs; a reload alone leaves both.
      await expect
        .poll(() => meltSummary(page), { timeout: 60_000 })
        .toEqual({ held: 0, paid: paid + 1, pending: 0 });
      // Once: one paid record for this melt quote, which the mint paid, for an invoice the mint saw paid.
      const paidForQuote = (await readMelts(page)).filter(
        ({ status, quoteId }) => status === "paid" && quoteId === meltQuote,
      );
      expect(paidForQuote.length).toBe(1);
      expect(await quoteStateAt(meltMint, "melt", meltQuote)).toBe("PAID");
      expect(await quoteState(targetMintUrl, quote.quote)).toBe("PAID");
      await expect
        .poll(() => readBalanceSat(page), { timeout: 60_000 })
        .toBeLessThan(balance - 29);
      const after = await readBalanceSat(page);
      expect(after).toBeGreaterThan(balance - 60);
      balance = after;
    });

    await test.step("a payment to the npub.cash address is collected", async () => {
      await payLightningAddress(identity.npub, 300);
      // The claim poll lists the server's quotes every 30 s.
      // The recovered melt's unused fee reserve may come back meanwhile.
      await expect
        .poll(() => readBalanceSat(page), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(balance + 300);
    });
    expect(mintUrl).not.toBe(targetMintUrl);

    balance = await readBalanceSat(page);
    const bob = await openSecondAccount(browser);
    try {
      await test.step("a token issued once despite a double tap is received by pasting it in a second account, and then shows as claimed", async () => {
        await gotoRoute(page, "wallet/tokens");
        await visible(page, "tokens-emit").click();
        await expectRoute(page, "wallet/token/emit");
        await typeAmount(page, 50);
        await visible(page, "token-emit-submit").dblclick();
        await expect.poll(() => routeOf(page)).toMatch(tokenRoute);
        await visible(page, "token-qr-show").click();
        await visible(page, "token-qr").click();
        const token = await page.evaluate(
          () => sessionStorage.getItem("test.clipboard") ?? "",
        );
        expect(token).toMatch(/^cashu/);

        await gotoRoute(bob.page, "wallet/token/new");
        await visible(bob.page, "token-paste-input").fill(token);
        await expectRoute(bob.page, "wallet/tokens");
        await bob.page.goto("/");
        await expect
          .poll(() => readBalanceSat(bob.page), { timeout: 30_000 })
          .toBeGreaterThan(45);
        // The issued token's screen notices the claim and returns to the list.
        await expectRoute(page, "wallet/tokens");
        await page.goto("/");
        const after = await readBalanceSat(page);
        expect(after).toBeLessThan(balance - 49);
        // A second token would have taken another 50.
        expect(after).toBeGreaterThan(balance - 100);
        balance = after;
      });

      await test.step("the second mint added becomes the default and moves nothing", async () => {
        await gotoRoute(page, "advanced/mints/new");
        await visible(page, "mint-url").fill(targetMintUrl);
        await visible(page, "mint-add-submit").click();
        await expect.poll(() => routeOf(page)).toMatch(/^advanced\/mint\/\w+$/);
        await expect(visible(page, "mint-detail-badges")).toContainText(
          "Default",
        );
        await expect(visible(page, "mint-fees")).toBeVisible();
        await page.goto("/");
        expect(await readBalanceSat(page)).toBe(balance);
      });

      await test.step("a double-tapped move from the first mint to the second moves once", async () => {
        const melts: string[] = [];
        page.on("request", (request) => {
          if (
            request.method() === "POST" &&
            new URL(request.url()).pathname === "/v1/melt/bolt11"
          )
            melts.push(request.url());
        });
        await gotoRoute(page, "advanced/mints");
        await visible(page, "mint-choice")
          .filter({ hasText: new URL(mintUrl).host })
          .getByRole("button")
          .first()
          .click();
        await visible(page, "mint-move-open").click();
        const form = visible(page, "mint-move-form");
        await form
          .getByRole("button", { exact: true, name: "Clear form" })
          .click();
        for (const digit of "100")
          await form.getByRole("button", { exact: true, name: digit }).click();
        await visible(page, "mint-move-estimate").click();
        await visible(page, "mint-move-confirm").dblclick();
        await expect(form).toHaveCount(0, { timeout: 60_000 });
        expect(melts).toHaveLength(1);
        await page.goto("/");
        const after = await readBalanceSat(page);
        expect(after).toBeLessThan(balance);
        expect(after).toBeGreaterThan(balance - 10);
        balance = after;
        await gotoRoute(page, "advanced/mints");
        await visible(page, "mint-choice")
          .filter({ hasText: new URL(targetMintUrl).host })
          .getByRole("button")
          .first()
          .click();
        await expect(visible(page, "mint-balance")).toContainText("100");
      });

      await test.step("a contact is paid by a token in a message", async () => {
        await gotoRoute(bob.page, "profile/edit");
        await visible(bob.page, "profile-edit-name").fill("Bob Expo");
        await visible(bob.page, "profile-save").click();
        await expectRoute(bob.page, "profile");
        await gotoRoute(page, "contacts");
        await visible(page, "contact-add-button").click();
        await visible(page, "contact-search-input").fill(bob.npub);
        await visible(page, "contact-search-input").press("Enter");
        await visible(page, "contact-candidate-save").click({
          timeout: 30_000,
        });
        await expectRoute(page, "contacts");
        // The list may still settle under the first tap.
        await expect(async () => {
          await page
            .getByRole("button", { name: "Bob Expo" })
            .first()
            .click({ timeout: 5_000 });
          await expect
            .poll(() => routeOf(page), { timeout: 5_000 })
            .toMatch(/^chat\/\w+$/);
        }).toPass({ timeout: 30_000 });
        await visible(page, "open-contact").click();
        await expect.poll(() => routeOf(page)).toMatch(/^contact\/\w+$/);
        await visible(page, "contact-pay").click();
        await expect.poll(() => routeOf(page)).toMatch(/^contact\/\w+\/pay$/);
        await typeAmount(page, 30);
        await visible(page, "pay-send").click();
        await expect.poll(() => routeOf(page)).toMatch(/^chat\/\w+$/);
        await page.goto("/");
        await expect
          .poll(() => readBalanceSat(page))
          .toBeLessThan(balance - 29);
        expect(await readBalanceSat(page)).toBeGreaterThan(balance - 40);
      });
      bob.errors.assertClean();
    } finally {
      await bob.context.close();
    }
    errors.assertClean();
  } finally {
    await context.close();
  }
});

const tokenRoute = /^wallet\/token\/[0-9a-f]+$/;

/** A second funded-from-nothing account on its own context, its wallet open. */
const openSecondAccount = async (browser: Browser) => {
  const identity = await createSeedIdentity();
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: MOBILE_VIEWPORT,
  });
  const page = await context.newPage();
  const errors = watchAppErrors(page, "expo-wallet-bob");
  await setBaseStorage(page);
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);
  await openWallet(page);
  return { context, errors, npub: identity.npub, page };
};
