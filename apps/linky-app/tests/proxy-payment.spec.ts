/**
 * Proxy payment (bank payment offer) — happy path, three real app instances.
 *
 * A (offerer) scans a bank QR and offers it to two contacts. B and C accept
 * while A is offline. When A reconnects, exactly one receives bank details;
 * the other ends at accepted_by_other without ever seeing them. The winner
 * marks the bank payment paid, A confirms settlement, and the winner receives sats.
 *
 * Needs the docker stack up — see playwright.config.ts.
 *
 * Two recipients, not one, is deliberate: with a single recipient the lease
 * lock and the sentCandidateKeys guard are dead code, so broadcasting the bank
 * details to every acceptor would keep a one-recipient test green.
 *
 * B's and C's clocks run a minute ahead of A's, as phone clocks drift: every
 * acceptance is then dated after the moment A answers it.
 *
 * Not covered: multi-relay delivery, offer expiry, src/sw.ts
 * (service workers are blocked below), multi-mint candidate ordering,
 * npub.cash flows, EUR/bysquare payloads.
 */
import { createHash } from "node:crypto";
import jsQR from "jsqr";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type Route,
} from "@playwright/test";
import {
  expectSingleLoad,
  MOBILE_VIEWPORT,
  readBalanceSat,
  setBaseStorage,
  waitForNetworkReady,
} from "./helpers/appState";
import {
  addContactByNpub,
  waitForContactStatusFetched,
} from "./helpers/contacts";
import { expectNoBootErrorPanel, watchAppErrors } from "./helpers/diagnostics";
import {
  createSeedIdentity,
  setSeedLoginStorage,
  type SeedIdentity,
} from "./helpers/identity";
import {
  FIXTURE_AMOUNT_SAT,
  stubFiatRates,
  stubThirdPartyAssets,
} from "./helpers/network";
import {
  expectRoute,
  expoRoutePath,
  onExpoBuild,
  openRoute,
} from "./helpers/routes";
import { shown } from "./helpers/targets";
import { topUp } from "./helpers/wallet";
import {
  npubToHex,
  publishProfileStatusToRelay,
  waitForProfileStatusOnRelay,
  watchNostrInbox,
} from "./helpers/relay";
import {
  SPD_ACCOUNT,
  SPD_MESSAGE,
  SPD_PAYLOAD,
  SPD_QR_PNG_BASE64,
  SPD_VARIABLE_SYMBOL,
} from "./fixtures/bankPaymentQr";

/** Within what relays and Evolu tolerate, and longer than A takes to answer. */
const PAYER_CLOCK_AHEAD_MS = 60_000;

/** A funds this much so the offer never trips the insufficient-balance guard. */
const FUNDING_SAT = 100;

/**
 * The local mint charges input_fee_ppk: 100 (it is not fee-free), so the
 * receiver nets slightly less than the offered amount.
 */
const MAX_REDEEM_FEE_SAT = 2;

interface StoredSpdRecord {
  offerId: string;
  pin?: { delivered: boolean; peer: string };
}

/** The bank QR records the offerer's app keeps, one per offer. */
const readSpdRecords = (page: Page): Promise<StoredSpdRecord[]> =>
  page.evaluate(
    () =>
      new Promise<StoredSpdRecord[]>((resolve, reject) => {
        const request = indexedDB.open("linky.bank_payment_offer_spd", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("offers", { keyPath: "offerId" });
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const all = db.transaction("offers").objectStore("offers").getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result);
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );

interface Account {
  context: BrowserContext;
  errors: ReturnType<typeof watchAppErrors>;
  identity: SeedIdentity;
  label: string;
  page: Page;
  waitForInbox: () => Promise<void>;
}

const bootAccount = async (
  browser: Browser,
  label: string,
  clockAheadMs = 0,
): Promise<Account> => {
  const identity = await createSeedIdentity();
  const context = await browser.newContext({
    // Playwright cannot intercept service-worker requests, and src/sw.ts
    // caches cross-origin images — with a SW active the dicebear/blossom stubs
    // below would silently stop applying.
    serviceWorkers: "block",
    viewport: { ...MOBILE_VIEWPORT },
  });
  if (clockAheadMs) {
    await context.clock.install({ time: Date.now() + clockAheadMs });
  }

  const page = await context.newPage();
  const errors = watchAppErrors(page, label);
  const waitForInbox = watchNostrInbox(page, identity.npub);

  await setBaseStorage(page);
  await setSeedLoginStorage(page, identity);
  await stubFiatRates(page);
  await stubThirdPartyAssets(page);

  await page.goto("/#wallet");
  await waitForNetworkReady(page);
  await expectNoBootErrorPanel(page, label);
  await expectSingleLoad(page, label);

  return { context, errors, identity, label, page, waitForInbox };
};

/**
 * Advertise CZK proxy payments, then prove the NIP-38 status actually landed
 * on the relay. The settings switch requires push notifications, which this
 * service-worker-blocked browser cannot register, so the status event is
 * signed by the test; the settings page itself is only checked to exist.
 */
const advertiseCzk = async (account: Account): Promise<void> => {
  await openRoute(account.page, "proxy");
  const czkSwitch = account.page.getByRole("switch", {
    name: "Payments in CZK",
  });
  await expect(czkSwitch).toBeVisible();
  await expect(czkSwitch).not.toBeChecked();
  await publishProfileStatusToRelay(account.identity.nsec, ["CZK"]);
  await waitForProfileStatusOnRelay(account.identity.npub, "CZK");
};

const walletBalance = async (page: Page): Promise<number> => {
  // The Expo app opens the wallet in-app: a load of the old hash would reload it.
  if (onExpoBuild()) {
    await openRoute(page, "wallet");
    return readBalanceSat(page);
  }
  const currentHash = new URL(page.url()).hash || "#wallet";
  await page.goto("/#wallet");
  const value = await readBalanceSat(page);
  if (currentHash !== "#wallet") await page.goto(`/${currentHash}`);
  return value;
};

const paymentQr = (page: Page) =>
  page.getByRole("img", { name: "Bank payment QR code" });

/**
 * Waits until the page shows the offer's detail. The Vite hash names the
 * offer; the Expo path salts it with the page's own salt, so its last segment
 * is compared with the offer id salted on that page.
 */
const expectExpoOfferDetail = async (page: Page, offerId: string) => {
  const offerSegment = (
    await expoRoutePath(page, `chat/any/bank-payment-offer/${offerId}`)
  )
    .split("/")
    .pop();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 60_000 })
    .toMatch(new RegExp(`^/chat/[^/]+/bank-payment-offer/${offerSegment}$`));
};

const offerDetailUrl = (page: Page) =>
  new URL(page.url()).hash.match(
    /^#chat\/([^/]+)\/bank-payment-offer\/([^/]+)$/,
  );

test("proxy payment: bank details reach exactly one acceptor, who is paid in sats", async ({
  browser,
}, testInfo) => {
  const a = await bootAccount(browser, "A");
  const b = await bootAccount(browser, "B", PAYER_CLOCK_AHEAD_MS);
  const c = await bootAccount(browser, "C", PAYER_CLOCK_AHEAD_MS);
  const accounts = [a, b, c];

  try {
    await test.step("A funds a wallet", async () => {
      await topUp(a.page, FUNDING_SAT);
      await expect
        .poll(() => readBalanceSat(a.page), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(FUNDING_SAT);
    });

    await test.step("B and C advertise CZK and it reaches the relay", async () => {
      await advertiseCzk(b);
      await advertiseCzk(c);
    });

    const offererChatByRecipientNpub = new Map<string, string>();

    // Ordering is load-bearing: an empty status query is cached as null and
    // never retried, so B and C must have their status on the relay before A
    // adds them as contacts.
    await test.step("A adds B and C", async () => {
      // One at a time: adding the second contact while the first's status fetch
      // is in flight loses that status (see waitForContactStatusFetched).
      offererChatByRecipientNpub.set(
        b.identity.npub,
        await addContactByNpub(a.page, b.identity.npub),
      );
      await waitForContactStatusFetched(a.page, b.identity.npub);
      offererChatByRecipientNpub.set(
        c.identity.npub,
        await addContactByNpub(a.page, c.identity.npub),
      );
      await waitForContactStatusFetched(a.page, c.identity.npub);
    });

    await test.step("B and C add A and sit in the chat", async () => {
      // ChatPage's auto-open effect bails on unknown contacts, so A must be a
      // real contact and the acceptors must sit on the chat route.
      const chatA = await addContactByNpub(b.page, a.identity.npub);
      await openRoute(b.page, `chat/${encodeURIComponent(chatA)}`);
      const chatAForC = await addContactByNpub(c.page, a.identity.npub);
      await openRoute(c.page, `chat/${encodeURIComponent(chatAForC)}`);
    });

    await test.step("all accounts finish inbox backfill", async () => {
      await Promise.all(accounts.map((account) => account.waitForInbox()));
    });

    const offerId =
      await test.step("A scans the bank QR and offers it", async () => {
        await openRoute(a.page, "wallet");
        // Only the Send entry point (scanEntryPoint === "send") lets the
        // scanner accept a bank payment.
        await a.page.getByRole("button", { name: "Send" }).click();

        // A headless camera failure does not close the scanner (only closeScan
        // does), so its Gallery button still picks an image.
        const chooser = a.page.waitForEvent("filechooser");
        await a.page
          .getByRole("dialog", { name: "Send" })
          .getByRole("button", { name: "Gallery" })
          .click();
        await (
          await chooser
        ).setFiles({
          buffer: Buffer.from(SPD_QR_PNG_BASE64, "base64"),
          mimeType: "image/png",
          name: "spd-qr.png",
        });

        if (onExpoBuild()) await expectRoute(a.page, "wallet/bank-payment");
        else
          await a.page.waitForURL(/#wallet\/bank-payment\//, {
            timeout: 30_000,
          });

        // buildSpdRows renders ACC, X-VS and MSG from this fixture as rows;
        // AM/CC feed the header.
        await expect(a.page.getByTestId("bank-payment-row")).toHaveCount(3);

        const chips = a.page.getByTestId("bank-payment-offer-contact");
        await expect(chips).toHaveCount(2, { timeout: 60_000 });
        await expect(chips.nth(0)).toHaveAttribute("aria-pressed", "true");
        await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "true");

        // This exact label proves the recipient count, sufficient balance and
        // parsed fiat rates at once.
        const cta = a.page.getByRole("button", {
          name: "Ask 2 contacts to pay",
        });
        await expect(cta).toBeEnabled();
        await cta.click();

        if (onExpoBuild()) {
          // The Expo path salts the offer id; A's stored bank QR record names it.
          await expect
            .poll(async () => (await readSpdRecords(a.page)).length, {
              timeout: 60_000,
            })
            .toBe(1);
          const [record] = await readSpdRecords(a.page);
          if (!record) throw new Error("A stored no bank QR record");
          await expectExpoOfferDetail(a.page, record.offerId);
          return record.offerId;
        }
        await a.page.waitForURL(/#chat\/[^/]+\/bank-payment-offer\/[^/]+$/, {
          timeout: 60_000,
        });
        const match = offerDetailUrl(a.page);
        if (!match?.[1] || !match[2]) {
          throw new Error(`invalid offer detail URL ${a.page.url()}`);
        }
        return decodeURIComponent(match[2]);
      });

    await test.step("asking again for the same bank QR opens the live offer", async () => {
      await a.page.goBack();
      if (onExpoBuild()) await expectRoute(a.page, "wallet/bank-payment");
      else await a.page.waitForURL(/#wallet\/bank-payment\//);
      const cta = a.page.getByRole("button", { name: "Ask 2 contacts to pay" });
      await expect(cta).toBeEnabled({ timeout: 60_000 });
      await cta.click();
      if (onExpoBuild()) await expectExpoOfferDetail(a.page, offerId);
      else
        await a.page.waitForURL(new RegExp(`bank-payment-offer/${offerId}$`), {
          timeout: 60_000,
        });
      expect(
        await readSpdRecords(a.page),
        "A created no second offer",
      ).toHaveLength(1);
    });

    await test.step("B and C accept while A is offline", async () => {
      // Both acceptors must be on the offer page before the first accept:
      // A's auto-responder terminates every other candidate the moment one
      // accept arrives, so an acceptor whose offer delivery lags the winner's
      // accept round-trip would (correctly) never auto-open and never get to
      // accept — the concurrent second accept this test exists for would
      // silently not happen.
      for (const account of [b, c]) {
        if (onExpoBuild()) await expectExpoOfferDetail(account.page, offerId);
        else
          await account.page.waitForURL(
            new RegExp(`bank-payment-offer/${offerId}$`),
            { timeout: 60_000 },
          );
      }
      // Let both acceptances reach the relay before A can close the loser's offer.
      await a.context.setOffline(true);
      try {
        for (const account of [b, c]) {
          await account.page
            .getByRole("button", { name: "Accept", exact: true })
            .click();
          await expect(
            shown(
              account.page.getByText("Waiting for bank details.", {
                exact: false,
              }),
            ),
          ).toBeVisible();
        }
      } finally {
        await a.context.setOffline(false);
      }
    });

    const { loser, winner } =
      await test.step("the auto-responder sends bank details to exactly one acceptor", async () => {
        // The payment rows are collapsed by default, so the rendered QR is
        // the winner's marker.
        const hasBankDetails = async (account: Account) =>
          (await paymentQr(account.page).count()) > 0;

        // Time-boxed so a broken first publish attempt is not hidden by the
        // responder's 30s retry loop.
        await expect
          .poll(
            async () => (await hasBankDetails(b)) || (await hasBankDetails(c)),
            { timeout: 60_000 },
          )
          .toBe(true);

        const bWon = await hasBankDetails(b);
        return { loser: bWon ? c : b, winner: bWon ? b : c };
      });

    await test.step("A shows the bank details sent to the winner", async () => {
      await expect(
        shown(a.page.getByText("Details sent", { exact: true })),
      ).toBeVisible({ timeout: 60_000 });
    });

    await test.step("the loser never sees the bank details", async () => {
      await expect(loser.page.getByTestId("bank-payment-fields")).toHaveCount(
        0,
      );
      await expect(paymentQr(loser.page)).toHaveCount(0);
      await expect(
        shown(
          loser.page.getByText("Someone else accepted the offer first", {
            exact: false,
          }),
        ),
      ).toBeVisible({ timeout: 60_000 });

      await expect(
        shown(
          loser.page.getByText("Waiting for bank details.", { exact: false }),
        ),
      ).toBeHidden();
      await testInfo.attach("losing recipient sees the winner decision", {
        body: await loser.page.screenshot(),
        contentType: "image/png",
      });

      expect(
        await readSpdRecords(a.page),
        "A pinned the bank details to the winner and saw them delivered",
      ).toContainEqual(
        expect.objectContaining({
          offerId,
          pin: { delivered: true, peer: npubToHex(winner.identity.npub) },
        }),
      );
    });

    await test.step("the winner received the payment info intact", async () => {
      await winner.page
        .getByRole("button", { name: "Payment details" })
        .click();
      const fields = winner.page.getByTestId("bank-payment-fields");
      await expect(fields).toContainText(SPD_ACCOUNT);
      await expect(fields).toContainText(SPD_VARIABLE_SYMBOL);
      await expect(fields).toContainText(SPD_MESSAGE);

      // Decode the rendered QR to prove the payload survived
      // offerer -> relay -> acceptor -> re-render byte for byte.
      const svgMarkup = await paymentQr(winner.page)
        .locator("svg")
        .evaluate((svg) => new XMLSerializer().serializeToString(svg));
      const pixels = await winner.page.evaluate(async (markup) => {
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
        await img.decode();
        // The SVG has no quiet zone; jsQR needs a white margin to find the code.
        const margin = 32;
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth + margin * 2;
        canvas.height = img.naturalHeight + margin * 2;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas context unavailable");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, margin, margin);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return {
          data: Array.from(data.data),
          width: data.width,
          height: data.height,
        };
      }, svgMarkup);
      const decoded = jsQR(
        new Uint8ClampedArray(pixels.data),
        pixels.width,
        pixels.height,
      );
      expect(decoded?.data).toBe(SPD_PAYLOAD);
    });

    await test.step("the winner marks the bank payment paid", async () => {
      const paid = winner.page.getByRole("button", { name: "I paid" });
      await expect(paid).toBeEnabled();
      await paid.click();
      await expect(
        shown(winner.page.getByText("Waiting for your sats", { exact: false })),
      ).toBeVisible({ timeout: 60_000 });
    });

    await test.step("the winner attaches a payment confirmation, which A receives", async () => {
      const blobs = new Map<string, Buffer>();
      const serveBlobs = async (route: Route) => {
        const request = route.request();
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (request.method() === "PUT") {
          const body = request.postDataBuffer();
          if (!body) throw new Error("Empty confirmation upload");
          const sha256 = createHash("sha256").update(body).digest("hex");
          const url = `https://blossom.primal.net/${sha256}`;
          blobs.set(url, body);
          await route.fulfill({ headers, json: { url, sha256 } });
          return;
        }
        const body = blobs.get(request.url());
        if (!body) return route.fallback();
        await route.fulfill({ headers, body, contentType: "text/plain" });
      };
      for (const page of [winner.page, a.page])
        await page.route("https://blossom.primal.net/**", serveBlobs);
      const png = await winner.page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 48;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("No canvas context");
        context.fillStyle = "#2ecc71";
        context.fillRect(0, 0, 64, 48);
        return canvas.toDataURL("image/png").split(",")[1] ?? "";
      });
      const chooser = winner.page.waitForEvent("filechooser");
      await shown(
        winner.page.getByRole("button", { name: "Attach confirmation" }),
      ).click();
      await (
        await chooser
      ).setFiles({
        name: "confirmation.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
      });
      await expect(
        shown(winner.page.getByText("Payment confirmation", { exact: true })),
      ).toBeVisible();
      await expect.poll(() => blobs.size, { timeout: 30_000 }).toBe(1);

      const winnerChatId = offererChatByRecipientNpub.get(winner.identity.npub);
      if (!winnerChatId) throw new Error("winner chat not found");
      await openRoute(a.page, `chat/${encodeURIComponent(winnerChatId)}`);
      await expect
        .poll(
          () =>
            a.page
              .locator('[aria-label="Open image"] img')
              .evaluateAll((images) =>
                images.some(
                  (image) =>
                    image instanceof HTMLImageElement &&
                    image.complete &&
                    image.naturalWidth > 0,
                ),
              ),
          { timeout: 60_000 },
        )
        .toBe(true);
    });

    await test.step("A settles and the winner is paid in sats", async () => {
      const winnerChatId = offererChatByRecipientNpub.get(winner.identity.npub);
      if (!winnerChatId) throw new Error("winner chat not found");
      await openRoute(a.page, `chat/${encodeURIComponent(winnerChatId)}`);
      const settle = a.page.getByRole("button", {
        name: "Mark done",
      });
      await expect(settle).toBeVisible({ timeout: 60_000 });
      const offerCard = a.page
        .getByTestId("chat-bank-payment-offer-card")
        .filter({ has: settle });
      await expect(
        offerCard.getByRole("button", { name: "Details" }),
      ).toBeVisible();
      await expect(
        a.page.getByText("Camera not available.", { exact: true }),
      ).toBeHidden();
      await testInfo.attach("mark payment done from chat", {
        body: await offerCard.screenshot(),
        contentType: "image/png",
      });

      // Park the winner on the wallet page and stay there: re-mounting the
      // settled offer detail triggers its auto-return-to-chat effect, which
      // races with (and can clobber) a subsequent goto to #wallet.
      await openRoute(winner.page, "wallet");

      await expect(settle).toBeEnabled();
      await settle.click();
      await expect
        .poll(() => readBalanceSat(winner.page), { timeout: 60_000 })
        .toBeGreaterThanOrEqual(FIXTURE_AMOUNT_SAT - MAX_REDEEM_FEE_SAT);

      const received = await readBalanceSat(winner.page);
      expect(received).toBeLessThanOrEqual(FIXTURE_AMOUNT_SAT);
      expect(received).toBeGreaterThanOrEqual(
        FIXTURE_AMOUNT_SAT - MAX_REDEEM_FEE_SAT,
      );

      const senderBalance = await walletBalance(a.page);
      expect(FUNDING_SAT - senderBalance).toBeGreaterThanOrEqual(
        FIXTURE_AMOUNT_SAT,
      );
    });

    await test.step("A's stored bank details are cleaned up", async () => {
      // Cleanup runs in the auto-responder effect, not inside settle, so poll.
      await expect
        .poll(() => readSpdRecords(a.page), { timeout: 60_000 })
        .toEqual([]);
    });

    for (const account of accounts) {
      await expectSingleLoad(account.page, account.label);
      await expectNoBootErrorPanel(account.page, account.label);
      account.errors.assertClean();
    }
  } finally {
    for (const account of accounts) await account.context.close();
  }
});
