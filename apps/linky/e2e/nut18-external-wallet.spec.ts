import { expect, test, type Page } from "@playwright/test";
import { nip19 } from "nostr-tools";
import { readBalanceSat, setBaseStorage } from "./helpers/appState";
import { addContactByNpub } from "./helpers/contacts";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { NOSTR_RELAY_URL } from "./helpers/stack";
import { watchNostrInbox } from "./helpers/relay";
import { shardRows } from "./helpers/linkyHooks";
import { expectRoute, onExpoBuild, openRoute } from "./helpers/routes";
import { guided, shown } from "./helpers/targets";
import {
  ExternalWallet,
  mintToken,
  mintWallet,
  mintProofs,
} from "./helpers/externalWallet";
import {
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";

test.use({
  viewport: { width: 390, height: 844 },
  serviceWorkers: "block",
  ignoreHTTPSErrors: true,
});

const button = (page: Page, name: string) =>
  shown(page.getByRole("button", { name, exact: true }));

const enterAmount = async (page: Page, amount: number) => {
  await button(page, "Clear form").click();
  for (const digit of String(amount)) await button(page, digit).click();
};

const importFunds = async (page: Page, mint: string, amount: number) => {
  await openRoute(page, "wallet/token/new");
  await shown(page.locator("textarea")).fill(await mintToken(mint, amount));
  if (onExpoBuild()) await expectRoute(page, "wallet/tokens");
  else await expect(page).toHaveURL(/#wallet\/tokens$/);
};

const chooseDefaultMint = async (page: Page, mint: string) => {
  await openRoute(page, "advanced/mints/new");
  await shown(page.getByLabel("Mint URL")).fill(mint);
  await button(page, "Add").click();
  await expect(
    shown(page.getByTestId("mint-detail-badges")).getByText("Default", {
      exact: true,
    }),
  ).toBeVisible();
};

const pasteRequest = async (page: Page, request: string) => {
  // The Expo Send button opens the screen that takes pasted text; its scanner comes later.
  if (onExpoBuild()) {
    await openRoute(page, "wallet/pay");
    await guided(page, "manual-pay-input").fill(request);
    await guided(page, "manual-pay-continue").click();
    return;
  }
  await page.goto("/#wallet");
  await page.evaluate((text) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => text, writeText: async () => {} },
    });
  }, request);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Send", exact: true })
    .getByRole("button", { name: "Paste", exact: true })
    .click();
};

const scenarios = [
  { name: "1 nostr transport", mints: [mintUrl] },
  {
    name: "2 non-default mint first",
    mints: [mintUrl, targetMintUrl],
    fundBoth: true,
  },
  {
    name: "3 Lightning through a new mint",
    mints: [targetMintUrl],
    lightning: true,
  },
  { name: "4 POST transport", mints: [mintUrl], post: true },
  { name: "5 amountless request", mints: [mintUrl], amountless: true },
  { name: "6 P2PK locked request", mints: [mintUrl], locked: true },
] as const;

for (const scenario of scenarios) {
  test(`external wallet: ${scenario.name}`, async ({ page }, testInfo) => {
    const external = new ExternalWallet();
    await external.start(NOSTR_RELAY_URL);
    try {
      await setBaseStorage(page);
      await setSeedLoginStorage(page, await createSeedIdentity());
      await stubFiatRates(page);
      await stubThirdPartyAssets(page);
      const publishedRelays = new Map<string, Set<string>>();
      page.on("websocket", (socket) => {
        const relay = socket.url().replace(/\/$/, "");
        if (relay !== NOSTR_RELAY_URL && relay !== external.relayUrl) return;
        socket.on("framesent", ({ payload }) => {
          const frame: unknown = JSON.parse(String(payload));
          if (!Array.isArray(frame) || frame[0] !== "EVENT") return;
          const event: unknown = frame[1];
          if (
            typeof event !== "object" ||
            event === null ||
            !("id" in event) ||
            typeof event.id !== "string"
          )
            return;
          const relays = publishedRelays.get(event.id) ?? new Set<string>();
          relays.add(socket.url().replace(/\/$/, ""));
          publishedRelays.set(event.id, relays);
        });
      });
      await importFunds(page, mintUrl, 128);
      if ("fundBoth" in scenario) {
        await importFunds(page, targetMintUrl, 64);
        await openRoute(
          page,
          `advanced/mint/${encodeURIComponent(targetMintUrl)}`,
        );
        const balance = shown(page.getByLabel("Balance", { exact: true }));
        await expect(balance).toContainText("63");
        await chooseDefaultMint(page, mintUrl);
        await expect(balance).toContainText("127");
      }
      if ("lightning" in scenario) {
        // Prove the real stack supports cross-mint Lightning before exercising Linky's fallback.
        const source = await mintWallet(mintUrl);
        const target = await mintWallet(targetMintUrl);
        const invoice = await target.createMintQuoteBolt11(4);
        const quote = await source.createMeltQuoteBolt11(invoice.request);
        const result = await source.meltProofsBolt11(
          quote,
          await mintProofs(mintUrl, 32),
        );
        test.skip(
          result.quote.state !== "PAID",
          `stack cross-mint melt returned ${result.quote.state}`,
        );
      }
      const amount = 8;
      const encoded = external.request({
        amount: "amountless" in scenario ? undefined : amount,
        mints: [...scenario.mints],
        post: "post" in scenario,
        locked: "locked" in scenario,
      });
      await testInfo.attach("external-request.txt", {
        body: encoded,
        contentType: "text/plain",
      });
      await pasteRequest(page, encoded);
      if ("amountless" in scenario) {
        await shown(page.getByLabel("Amount", { exact: true })).fill(
          String(amount),
        );
        // The Expo pay screen below the amount dialog has its own Continue.
        await (
          onExpoBuild()
            ? shown(page.getByRole("dialog")).getByRole("button", {
                name: "Continue",
                exact: true,
              })
            : button(page, "Continue")
        ).click();
      }
      if ("lightning" in scenario) {
        await expect(
          shown(
            page.getByText(
              `Pay through ${new URL(targetMintUrl).host}? It will be added to your mints.`,
              { exact: true },
            ),
          ),
        ).toBeVisible();
      }
      const send = shown(
        page.getByRole("dialog", { name: "Confirm payment", exact: true }),
      ).getByRole("button", { name: "Pay", exact: true });
      // Scan payments above the auto-pay limit, HTTP, and amountless requests show confirmation.
      await expect
        .poll(
          async () =>
            external.posts.length +
            external.inbox.filter((message) => message.content.startsWith("{"))
              .length +
            (await send.count()),
        )
        .toBeGreaterThan(0);
      if (await send.count()) await send.click();
      await expect.poll(() => external.errors).toEqual([]);
      await expect
        .poll(
          () =>
            external.posts.length +
            external.inbox.filter((message) => message.content.startsWith("{"))
              .length,
          { timeout: 60_000 },
        )
        .toBeGreaterThan(0);
      const text =
        "post" in scenario
          ? external.posts[0].body
          : external.inbox.find((message) => message.content.startsWith("{"))!
              .content;
      await testInfo.attach("observed-payment.json", {
        body: text,
        contentType: "application/json",
      });
      const result = await external.validateAndRedeem(text, encoded, amount);
      await testInfo.attach("redemption.json", {
        body: JSON.stringify(result),
        contentType: "application/json",
      });
      expect
        .soft(result.mint)
        .toBe("fundBoth" in scenario ? targetMintUrl : scenario.mints[0]);
      if ("post" in scenario) {
        expect(external.posts[0].method).toBe("POST");
        expect(external.posts[0].contentType).toContain("application/json");
      } else {
        const wrapId = external.inbox.find(
          (message) => message.content === text,
        )!.wrapId;
        // The relay hands the wrap to the inbox before Playwright reports the
        // frame that carried it, so both relays are polled.
        await expect
          .poll(() => publishedRelays.get(wrapId)?.has(external.relayUrl))
          .toBe(true);
        await expect
          .poll(() => publishedRelays.get(wrapId)?.has(NOSTR_RELAY_URL))
          .toBe(true);
      }
      // The payee nets the requested (or entered) amount after its input fee.
      expect(
        result.redeemed,
        `NUT-18 Input fees: face=${result.face}, fee=${result.fee}, requested=${amount}`,
      ).toBeGreaterThanOrEqual(amount);
    } finally {
      await external.close();
    }
  });
}

test("external wallet: 7 Linky QR and conversation requests, 8 bare token, 9 wrong id", async ({
  page,
}, testInfo) => {
  const external = new ExternalWallet();
  await external.start(NOSTR_RELAY_URL);
  try {
    const identity = await createSeedIdentity();
    const pubkey = nip19.decode(identity.npub);
    if (pubkey.type !== "npub") throw new Error("expected npub");
    const inboxReady = watchNostrInbox(page, identity.npub);
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    // The universal method copies only the invoice; this test pays the request.
    await page.addInitScript(() => {
      localStorage.setItem("linky.receive_method.v1", "cashu");
    });
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);
    // FakeWallet auto-settles invoices. Keep only this unpaid Lightning leg pending at the browser boundary.
    await page.routeWebSocket(
      (url) => url.port === new URL(mintUrl).port,
      (socket) => socket.close(),
    );
    await page.route("**/v1/mint/quote/bolt11/*", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, state: "UNPAID", paid: false },
      });
    });
    await page.goto("/#wallet");
    await expect(page.getByLabel("Available balance")).toBeVisible();
    await inboxReady();
    await chooseDefaultMint(page, targetMintUrl);
    await chooseDefaultMint(page, mintUrl);
    const contactId = await addContactByNpub(
      page,
      nip19.npubEncode(external.pubkey),
    );
    const conversationUrl = page.url();
    await openRoute(page, "wallet/topup");
    await enterAmount(page, 8);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            sessionStorage.setItem("test.nut18.clipboard", text);
          },
        },
      });
    });
    await guided(page, "topup-show-invoice").click();
    await shown(page.getByTestId("topup-invoice-copy")).click();
    const copied = await page.evaluate(() =>
      sessionStorage.getItem("test.nut18.clipboard"),
    );
    expect(copied).toMatch(/^creqA/);
    const encoded = copied!;
    const request = external.decodeLinkyRequest(encoded, {
      amount: 8,
      pubkey: pubkey.data,
      mints: [mintUrl, targetMintUrl],
      relay: NOSTR_RELAY_URL,
    });
    await testInfo.attach("linky-request.json", {
      body: JSON.stringify(request.toRawRequest(), (_key, value) =>
        typeof value === "bigint" ? Number(value) : value,
      ),
      contentType: "application/json",
    });

    const expectTopupInvoice = () =>
      onExpoBuild()
        ? expectRoute(page, "wallet/topup/invoice")
        : expect(page).toHaveURL(/#wallet\/topup\/invoice$/);

    await test.step("8 a bare token is received without completing the open topup", async () => {
      await external.sendText(
        pubkey.data,
        [NOSTR_RELAY_URL],
        await mintToken(mintUrl, 9),
      );
      await expect
        .poll(
          async () =>
            (await shardRows(page, "cashu", "cashuOperation")).filter(
              (row) => row.kind === "receive" && row.status === "done",
            ).length,
        )
        .toBe(1);
      await expect(shown(page.getByTestId("topup-invoice-qr"))).toBeVisible();
      await expectTopupInvoice();
    });
    await test.step("9 a wrong request id receives funds without completing the topup", async () => {
      await external.pay(request, `wrong-${request.id}`);
      await expect
        .poll(
          async () =>
            (await shardRows(page, "cashu", "cashuOperation")).filter(
              (row) => row.kind === "receive" && row.status === "done",
            ).length,
        )
        .toBe(2);
      await expect(shown(page.getByTestId("topup-invoice-qr"))).toBeVisible();
      await expectTopupInvoice();
    });
    await test.step("7 the matching payload completes the QR topup", async () => {
      await external.pay(request);
      if (onExpoBuild()) await expectRoute(page, "wallet");
      else await expect(page).toHaveURL(/#wallet$/);
      await expect.poll(() => readBalanceSat(page)).toBe(24);
    });
    await test.step("7 a conversation request is decoded and paid independently", async () => {
      if (onExpoBuild()) await openRoute(page, `chat/${contactId}`);
      else await page.goto(conversationUrl);
      await guided(page, "chat-request").click();
      await enterAmount(page, 8);
      // The Expo request screen sends from the same button as a payment.
      await guided(page, onExpoBuild() ? "pay-send" : "request-send").click();
      await expect
        .poll(
          () =>
            external.inbox.filter((message) =>
              message.content.startsWith("creqA"),
            ).length,
        )
        .toBe(1);
      const chatRequest = external.decodeLinkyRequest(
        external.inbox.find((message) => message.content.startsWith("creqA"))!
          .content,
        {
          amount: 8,
          pubkey: pubkey.data,
          mints: [mintUrl, targetMintUrl],
          relay: NOSTR_RELAY_URL,
        },
      );
      const card = shown(page.getByTestId("chat-payment-request-card"));
      await expect(card).toHaveAttribute("data-status", "requested");
      await external.sendText(
        pubkey.data,
        [NOSTR_RELAY_URL],
        await mintToken(mintUrl, 9),
      );
      await expect
        .poll(
          async () =>
            (await shardRows(page, "cashu", "cashuOperation")).filter(
              (row) => row.kind === "receive" && row.status === "done",
            ).length,
        )
        .toBe(4);
      await expect(card).toHaveAttribute("data-status", "requested");
      await external.pay(chatRequest, `wrong-${chatRequest.id}`);
      await expect
        .poll(
          async () =>
            (await shardRows(page, "cashu", "cashuOperation")).filter(
              (row) => row.kind === "receive" && row.status === "done",
            ).length,
        )
        .toBe(5);
      await expect(card).toHaveAttribute("data-status", "requested");
      await external.pay(chatRequest);
      await expect(card).toHaveAttribute("data-status", "paid");
      await openRoute(page, "wallet");
      await expect.poll(() => readBalanceSat(page)).toBe(48);
    });
  } finally {
    await external.close();
  }
});
