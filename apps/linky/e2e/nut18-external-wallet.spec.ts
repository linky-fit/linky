import { expect, test, type Page } from "@playwright/test";
import { nip19 } from "nostr-tools";
import { readBalanceSat, setBaseStorage } from "./helpers/appState";
import { addContactByNpub } from "./helpers/contacts";
import { createSeedIdentity, setSeedLoginStorage } from "./helpers/identity";
import { stubFiatRates, stubThirdPartyAssets } from "./helpers/network";
import { NOSTR_RELAY_URL } from "./helpers/stack";
import {
  publishDmInboxToRelay,
  publishProfileToRelay,
  watchNostrInbox,
} from "./helpers/relay";
import { shardRows } from "./helpers/linkyHooks";
import { expectRoute, openRoute } from "./helpers/routes";
import { shown } from "./helpers/targets";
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
import { visible } from "./helpers/expoAccounts";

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
  await visible(page, "mint-trust-receive").click();
  await expectRoute(page, "wallet/tokens");
};

const chooseDefaultMint = async (page: Page, mint: string) => {
  await openRoute(page, "advanced/mints/new");
  await shown(page.getByLabel("Mint URL")).fill(mint);
  await visible(page, "mint-add-submit").click();
  await visible(page, "mint-set-default").click();
  await expect(
    shown(page.getByTestId("mint-detail-badges")).getByText("Default", {
      exact: true,
    }),
  ).toBeVisible();
};

const pasteRequest = async (page: Page, request: string) => {
  // The screen that takes pasted text.
  await openRoute(page, "wallet/pay");
  await visible(page, "manual-pay-input").fill(request);
  await visible(page, "manual-pay-continue").click();
};

const scenarios = [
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
        const balance = visible(page, "mint-balance");
        await expect(balance).toContainText("63");
        await openRoute(page, `advanced/mint/${encodeURIComponent(mintUrl)}`);
        await expect(visible(page, "mint-detail-badges")).toContainText(
          "Default",
        );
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
        amount,
        mints: [...scenario.mints],
      });
      await testInfo.attach("external-request.txt", {
        body: encoded,
        contentType: "text/plain",
      });
      await pasteRequest(page, encoded);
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
      // Scan payments above the auto-pay limit show confirmation.
      await expect
        .poll(
          async () =>
            external.inbox.filter((message) => message.content.startsWith("{"))
              .length + (await send.count()),
        )
        .toBeGreaterThan(0);
      if (await send.count()) await send.click();
      await expect.poll(() => external.errors).toEqual([]);
      await expect
        .poll(
          () =>
            external.inbox.filter((message) => message.content.startsWith("{"))
              .length,
          { timeout: 60_000 },
        )
        .toBeGreaterThan(0);
      const text = external.inbox.find((message) =>
        message.content.startsWith("{"),
      )!.content;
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
      const wrapId = external.inbox.find(
        (message) => message.content === text,
      )!.wrapId;
      await expect
        .poll(() => publishedRelays.get(wrapId)?.has(external.relayUrl))
        .toBe(true);
      await expect
        .poll(async () =>
          (await shardRows(page, "transactions", "transaction")).some(
            (row) =>
              row.direction === "out" &&
              row.method === "cashu_chat" &&
              row.status === "ok",
          ),
        )
        .toBe(true);
      expect(publishedRelays.get(wrapId)).toEqual(new Set([external.relayUrl]));
      // The payee nets the requested amount after its input fee.
      expect(
        result.redeemed,
        `NUT-18 Input fees: face=${result.face}, fee=${result.fee}, requested=${amount}`,
      ).toBeGreaterThanOrEqual(amount);
    } finally {
      await external.close();
    }
  });
}

const prepareCashuRequestCopy = async (page: Page) => {
  // The universal method copies only the invoice; this test pays the request.
  await page.addInitScript(() => {
    localStorage.setItem("linky.receive_method.v1", "cashu");
  });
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
};

const copyReceiveRequest = async (page: Page) => {
  await page.evaluate(() => {
    sessionStorage.removeItem("test.nut18.clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          sessionStorage.setItem("test.nut18.clipboard", text);
        },
      },
    });
  });
  await visible(page, "topup-show-invoice").click();
  await shown(page.getByTestId("topup-invoice-qr")).click();
  const copied = await page.evaluate(() =>
    sessionStorage.getItem("test.nut18.clipboard"),
  );
  expect(copied).toMatch(/^creqA/);
  return copied!;
};

for (const manual of [false, true])
  test(
    manual
      ? "a waiting Cashu payment survives choosing a default during a request"
      : "the first mint trusted on receive becomes the default for the next request",
    async ({ page }) => {
      const external = new ExternalWallet();
      await external.start(NOSTR_RELAY_URL);
      try {
        const identity = await createSeedIdentity();
        const pubkey = nip19.decode(identity.npub);
        if (pubkey.type !== "npub") throw new Error("expected npub");
        const ready = watchNostrInbox(page, identity.npub);
        await setBaseStorage(page);
        await setSeedLoginStorage(page, identity);
        await stubFiatRates(page);
        await stubThirdPartyAssets(page);
        await prepareCashuRequestCopy(page);
        const writes: string[] = [];
        page.on("request", (r) => {
          if (
            r.method() === "POST" &&
            ["/v1/swap", "/v1/mint/quote/bolt11"].includes(
              new URL(r.url()).pathname,
            )
          )
            writes.push(new URL(r.url()).pathname);
        });
        await page.goto("/#wallet");
        await ready();
        if (manual) {
          await openRoute(page, "advanced/mints/new");
          await visible(page, "mint-url").fill(mintUrl);
          await visible(page, "mint-add-submit").click();
          await expect(visible(page, "mint-set-default")).toBeVisible();
          await openRoute(page, "wallet");
        }
        await visible(page, "wallet-receive").click();
        await enterAmount(page, 21);
        const encoded = await copyReceiveRequest(page);
        const request = external.decodeLinkyRequest(encoded, {
          amount: 21,
          pubkey: pubkey.data,
          mints: [],
          relay: NOSTR_RELAY_URL,
        });
        await expect(visible(page, "topup-choose-mint")).toBeVisible();
        const dialog = page.getByRole("dialog");
        if (manual) {
          await visible(page, "topup-choose-mint").click();
          await expectRoute(page, "advanced/mints");
          await expect(
            shown(page.getByText("Choose a default mint")),
          ).toBeVisible();
          const incoming = await external.pay(
            request,
            request.id,
            targetMintUrl,
          );
          await expect(
            dialog.getByText(targetMintUrl, { exact: true }),
          ).toBeVisible();
          expect(writes).toEqual(["/v1/swap"]);
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
          await expect(visible(page, "mint-review-token")).toBeVisible();
          await visible(page, "mint-choice")
            .getByRole("button", { name: new RegExp(new URL(mintUrl).host) })
            .click();
          await visible(page, "mint-set-default").click();
          await expect(visible(page, "mint-detail-badges")).toContainText(
            "Default",
          );
          await button(page, "Back").click();
          await expectRoute(page, "advanced/mints");
          await visible(page, "mint-review-token")
            .getByTestId("review-payment")
            .click();
          await expect(
            dialog.getByText(targetMintUrl, { exact: true }),
          ).toBeVisible();
          await dialog.getByTestId("mint-trust-receive").click();
          await openRoute(page, "wallet");
          await expect.poll(() => readBalanceSat(page)).toBe(incoming);
          expect(writes).toEqual(["/v1/swap"]);
        } else {
          const picture = "https://blossom.primal.net/dave.png";
          await publishProfileToRelay(nip19.nsecEncode(external.secretKey), {
            name: "Dave",
            picture,
          });
          const paid = await external.pay(request, request.id, mintUrl);
          await expect(
            dialog.getByText("Dave sent you", { exact: true }),
          ).toBeVisible();
          const senderStatus = dialog.getByRole("button", {
            name: "Not in your contacts",
          });
          await expect(senderStatus).toHaveAttribute("aria-expanded", "false");
          await senderStatus.click();
          await expect(dialog.getByText("Not in your contacts")).toBeVisible();
          await expect(
            dialog
              .getByRole("img", { name: "Dave", exact: true })
              .locator("img"),
          ).toHaveAttribute("src", picture);

          await expect(
            dialog.getByText(mintUrl, { exact: true }),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
          await expect(visible(page, "topup-invoice-qr")).toHaveCount(0);
          await expectRoute(page, "wallet");
          expect(await readBalanceSat(page)).toBe(0);
          const preview = visible(page, "wallet-review-token");
          await expect(
            preview.getByText("Dave", { exact: true }),
          ).toBeVisible();
          await expect(preview.getByTestId("review-payment")).toHaveAttribute(
            "aria-label",
            /Dave · Not in your contacts/,
          );
          await expect(preview).toContainText(paid + " sat");
          await preview.getByTestId("review-payment").click();
          expect(writes).toEqual(["/v1/swap"]);
          await dialog.getByTestId("mint-trust-receive").click();
          await expectRoute(page, "wallet");
          await expect.poll(() => readBalanceSat(page)).toBe(paid);
          expect(writes).toEqual(["/v1/swap"]);
        }
        await visible(page, "wallet-receive").click();
        await enterAmount(page, 21);
        const next = external.decodeLinkyRequest(
          await copyReceiveRequest(page),
          {
            amount: 21,
            pubkey: pubkey.data,
            mints: [mintUrl],
            relay: NOSTR_RELAY_URL,
          },
        );
        expect(next.id).not.toBe(request.id);
        await expect(visible(page, "topup-invoice-qr")).toBeVisible();
        await expect(visible(page, "topup-choose-mint")).toHaveCount(0);
        expect(writes.at(-1)).toBe("/v1/mint/quote/bolt11");
        await page.unrouteAll({ behavior: "wait" });
      } finally {
        await external.close();
      }
    },
  );

test("external wallet: 7 Linky QR and conversation requests, 8 bare token, 9 wrong id", async ({
  page,
}, testInfo) => {
  const external = new ExternalWallet();
  await external.start(NOSTR_RELAY_URL);
  try {
    await publishDmInboxToRelay(nip19.nsecEncode(external.secretKey));
    const identity = await createSeedIdentity();
    const pubkey = nip19.decode(identity.npub);
    if (pubkey.type !== "npub") throw new Error("expected npub");
    const inboxReady = watchNostrInbox(page, identity.npub);
    await setBaseStorage(page);
    await setSeedLoginStorage(page, identity);
    await stubFiatRates(page);
    await stubThirdPartyAssets(page);
    await prepareCashuRequestCopy(page);
    await page.goto("/#wallet");
    await expect(page.getByLabel("Available balance")).toBeVisible();
    await inboxReady();
    await chooseDefaultMint(page, targetMintUrl);
    await chooseDefaultMint(page, mintUrl);
    const contactId = await addContactByNpub(
      page,
      nip19.npubEncode(external.pubkey),
    );
    await openRoute(page, "wallet/topup");
    await enterAmount(page, 8);
    const encoded = await copyReceiveRequest(page);
    const request = external.decodeLinkyRequest(encoded, {
      amount: 8,
      pubkey: pubkey.data,
      mints: [mintUrl],
      relay: NOSTR_RELAY_URL,
    });
    await testInfo.attach("linky-request.json", {
      body: JSON.stringify(request.toRawRequest(), (_key, value) =>
        typeof value === "bigint" ? Number(value) : value,
      ),
      contentType: "application/json",
    });

    const expectTopupInvoice = () => expectRoute(page, "wallet/topup/invoice");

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
      await expectRoute(page, "wallet");
      await expect.poll(() => readBalanceSat(page)).toBe(24);
    });
    await test.step("7 a conversation request is decoded and paid independently", async () => {
      await openRoute(
        page,
        `advanced/mint/${encodeURIComponent(targetMintUrl)}`,
      );
      const accept = shown(page.getByTestId("mint-accept-requests")).getByRole(
        "switch",
      );
      await accept.click();
      await openRoute(page, `chat/${contactId}`);
      await visible(page, "chat-request").click();
      await enterAmount(page, 8);
      // The request screen sends from the same button as a payment.
      await visible(page, "pay-send").click();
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
