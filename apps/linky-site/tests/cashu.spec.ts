import { expect, test, type Page } from "@playwright/test";
import { getEncodedToken } from "@cashu/cashu-ts";
import { Schema } from "effect";
import * as H from "../../../packages/linkshu/tests/integration/helpers";

const fillAndRedeem = async (page: Page, address: string) => {
  await page
    .getByRole("button", { name: /Show options|Další možnosti/ })
    .click();
  await page.getByLabel("Lightning address").fill(address);
  await page.getByRole("button", { name: "Redeem to address" }).click();
};
const openAndRedeem = async (
  page: Page,
  token: string,
  address = "alice@site-lnurl.example",
) => {
  await page.addInitScript(() => {
    localStorage.setItem("linky.lang", "en");
    localStorage.setItem("linky.display_currency.v1", "sat");
  });
  await page.goto("/cashu/");
  await page.getByLabel("Cashu token").fill(token);
  await page.getByRole("button", { name: "Show token" }).click();
  await expect(page.getByTestId("cashu-token-amount")).toContainText("64");
  await fillAndRedeem(page, address);
};

test("an unlisted mint advertising simulated Lightning cannot consume a token", async ({
  page,
}) => {
  const source = await H.loadMintWallet();
  const decoded = source.decodeToken(await H.fundToken(64));
  const token = getEncodedToken({
    ...decoded,
    mint: "https://unlisted-mint.example",
  });
  let [invoiceReqs, meltReqs] = [0, 0];
  await page.route("https://unlisted-mint.example/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/melt")) meltReqs++;
    const response = await route.fetch({
      url: `${H.mintUrl}${url.pathname}${url.search}`,
    });
    if (url.pathname !== "/v1/info") return route.fulfill({ response });
    const info = Schema.decodeUnknownSync(
      Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
    )(await response.text());
    return route.fulfill({
      response,
      json: { ...info, description: "Uses FakeWallet for simulated payments" },
    });
  });
  await page.route(
    "https://site-lnurl.example/**",
    (r) => (invoiceReqs++, r.abort("failed")),
  );
  await openAndRedeem(page, token);
  await expect(page.getByRole("alert")).toContainText(
    "cannot send a real Lightning payment",
  );
  await expect(page.getByRole("heading", { name: "Success" })).toHaveCount(0);
  expect([invoiceReqs, meltReqs]).toEqual([0, 0]);
  expect(
    (await source.checkProofsStates(decoded.proofs)).every(
      (s) => s.state === "UNSPENT",
    ),
  ).toBe(true);
});

for (const mode of [
  "proxy",
  "interrupted",
  "swap-interrupted",
  "rejected",
] as const) {
  test(`redeem a token through ${mode} LNURL and preserve payment across reload`, async ({
    page,
  }) => {
    const [token, target] = [
      await H.fundToken(64),
      await H.loadMintWallet(H.targetMintUrl),
    ];
    const [paidQuotes, errors]: [string[], string[]] = [[], []];
    page.on("pageerror", (e) => errors.push(e.message));
    let [proxyCalls, meltCalls, interrupted, reloaded, blockState] = [
      0,
      0,
      false,
      false,
      false,
    ];
    const lnurlRes = async (url: URL) => {
      const amount = url.searchParams.get("amount");
      if (!amount)
        return {
          tag: "payRequest",
          minSendable: 1000,
          maxSendable: 1_000_000,
          callback: "https://site-lnurl.example/invoice",
          metadata: JSON.stringify([["text/plain", "Site test"]]),
          commentAllowed: 100,
        };
      const q = await target.createMintQuoteBolt11(Number(amount) / 1000);
      paidQuotes.push(q.quote);
      return { pr: q.request };
    };
    await page.route("https://site-lnurl.example/**", async (r) =>
      mode === "proxy"
        ? r.abort("failed")
        : r.fulfill({ json: await lnurlRes(new URL(r.request().url())) }),
    );
    await page.route("**/api/lnurlp?**", async (r) => {
      proxyCalls++;
      const u = new URL(r.request().url());
      expect([
        u.searchParams.get("address"),
        u.searchParams.has("url"),
      ]).toEqual(["alice@site-lnurl.example", false]);
      await r.fulfill({ json: await lnurlRes(u) });
    });
    await page.route(`${H.mintUrl}/v1/checkstate`, (r) =>
      blockState ? r.abort("failed") : r.continue(),
    );
    if (mode === "rejected")
      await page.route(`${H.mintUrl}/v1/melt/bolt11`, (r) =>
        r.request().method() !== "POST" || ++meltCalls > 1
          ? r.continue()
          : r.fulfill({
              status: 400,
              json: {
                code: 11000,
                detail: "not enough inputs provided for melt",
              },
            }),
      );
    if (mode === "interrupted" || mode === "swap-interrupted") {
      await page.route(
        `${H.mintUrl}/v1/${mode === "swap-interrupted" ? "swap" : "melt/bolt11"}`,
        async (r) => {
          if (r.request().method() !== "POST" || interrupted)
            return r.continue();
          meltCalls++;
          expect((await r.fetch()).ok()).toBe(true);
          interrupted = true;
          await r.abort("failed");
        },
      );
      await page.route(`${H.mintUrl}/v1/melt/quote/bolt11/*`, (r) =>
        interrupted && !reloaded ? r.abort("failed") : r.continue(),
      );
    }
    await openAndRedeem(page, token);
    if (mode === "interrupted" || mode === "swap-interrupted") {
      await expect.poll(() => interrupted, { timeout: 20_000 }).toBe(true);
      const before = paidQuotes.length;
      await page.reload();
      reloaded = true;
      await expect(page.getByTestId("cashu-token-amount")).not.toHaveText(
        /^0\s*sat$/,
      );
      if (mode === "interrupted") {
        blockState = true;
        await fillAndRedeem(page, "different@site-lnurl.example");
        await expect(page.getByRole("alert")).toContainText(
          "Could not recover payment change",
          { timeout: 20_000 },
        );
        blockState = false;
        await page.getByRole("button", { name: "Redeem to address" }).click();
      } else await fillAndRedeem(page, "alice@site-lnurl.example");
      await expect(page.getByTestId("cashu-success")).toContainText(
        "alice@site-lnurl.example",
        { timeout: 45_000 },
      );
      if (mode === "interrupted") expect(paidQuotes).toHaveLength(before);
      expect(meltCalls).toBe(1);
    }
    await expect(page.getByRole("heading", { name: "Success" })).toBeVisible({
      timeout: 45_000,
    });
    expect(paidQuotes.length).toBeGreaterThan(0);
    const source = await H.loadMintWallet();
    expect(
      (await source.checkProofsStates(source.decodeToken(token).proofs)).every(
        (s) => s.state === "SPENT",
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
    if (mode === "proxy") expect(proxyCalls).toBeGreaterThan(1);
    if (mode === "interrupted") expect(interrupted).toBe(true);
    if (mode === "rejected")
      expect([meltCalls, paidQuotes.length > 1]).toEqual([2, true]);
    await page.reload();
    await expect(page.getByLabel("Cashu token")).toBeVisible();
  });
}
