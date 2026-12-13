import jsQR from "jsqr";
import { expect, type Page } from "@playwright/test";
import * as h from "./helpers";
import * as qr from "./fixtures/bankPaymentQr";

interface SpdRec {
  offerId: string;
  pin?: { delivered: boolean; peer: string };
}
const readSpd = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<SpdRec[]>((res, rej) => {
        const req = indexedDB.open("linky.bank_payment_offer_spd", 1);
        req.onupgradeneeded = () =>
          req.result.createObjectStore("offers", { keyPath: "offerId" });
        req.onerror = () => rej(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction("offers").objectStore("offers").getAll();
          all.onsuccess = () => (db.close(), res(all.result));
          all.onerror = () => rej(all.error);
        };
      }),
  );
const qrImg = (p: Page) => p.getByRole("img", { name: "Bank payment QR code" });
const atOffer = async (p: Page, oid: string) => {
  const seg = (await h.expoRoutePath(p, `chat/any/bank-payment-offer/${oid}`))
    .split("/")
    .pop();
  await h
    .poll(() => new URL(p.url()).pathname)
    .toMatch(new RegExp(`^/chat/[^/]+/bank-payment-offer/${seg}$`));
};

h.test(
  "proxy payment: bank details reach exactly one acceptor, who is paid in sats",
  async ({ bootAccount: boot }, info) => {
    const [a, b, c] = await Promise.all([
      boot("A", { singleLoad: true }),
      boot("B", { singleLoad: true, clockAheadMs: 60_000 }),
      boot("C", { singleLoad: true, clockAheadMs: 60_000 }),
    ]);
    await h.topUp(a.page, 100);
    await h.poll(() => h.bal(a.page)).toBeGreaterThanOrEqual(100);
    const chatByNpub = new Map<string, string>();
    for (const peer of [b, c]) {
      await h.open(peer.page, "proxy");
      const sw = h.sw(peer.page, "Payments in CZK");
      await h.see(sw);
      await expect(sw).not.toBeChecked();
      await h.pubRelay(peer.identity.nsec, {
        content: "CZK",
        kind: 30315,
        tags: [["d", "general"]],
      });
      await h.waitForProfileStatusOnRelay(peer.identity.npub, "CZK");
      chatByNpub.set(
        peer.identity.npub,
        await h.addC(a.page, peer.identity.npub),
      );
      await h.waitForContactStatusFetched(a.page, peer.identity.npub);
      await h.open(
        peer.page,
        `chat/${encodeURIComponent(await h.addC(peer.page, a.identity.npub))}`,
      );
    }
    await Promise.all([a, b, c].map((d) => d.waitForInbox()));
    await h.open(a.page, "wallet");
    await a.page.getByRole("button", { name: "Send" }).click();
    await h.pickFile(
      a.page,
      h.dlg(a.page, "Send").getByRole("button", { name: "Gallery" }),
      {
        buffer: Buffer.from(qr.SPD_QR_PNG_BASE64, "base64"),
        mimeType: "image/png",
        name: "spd-qr.png",
      },
    );
    await h.at(a.page, "wallet/bank-payment");
    await h.cnt(a.page.getByTestId("bank-payment-row"), 3);
    const chips = a.page.getByTestId("bank-payment-offer-contact");
    await h.cnt(chips, 2, 60_000);
    for (const i of [0, 1]) await h.attr(chips.nth(i), "aria-pressed", "true");
    const cta = a.page.getByRole("button", { name: "Ask 2 contacts to pay" });
    await expect(cta).toBeEnabled();
    await cta.click();
    await h.be(async () => (await readSpd(a.page)).length, 1, 60_000);
    const offerId = (await readSpd(a.page))[0]!.offerId;
    await atOffer(a.page, offerId);
    await a.page.goBack();
    await h.at(a.page, "wallet/bank-payment");
    await expect(cta).toBeEnabled({ timeout: 60_000 });
    await cta.click();
    await atOffer(a.page, offerId);
    expect(await readSpd(a.page)).toHaveLength(1);
    for (const d of [b, c]) await atOffer(d.page, offerId);
    await a.context.setOffline(true);
    try {
      for (const d of [b, c]) {
        await h.tap(d.page, "Accept");
        await h.see(h.txt(d.page, "Waiting for bank details.", false));
      }
    } finally {
      await a.context.setOffline(false);
    }
    const hasQr = async (d: h.Device) => (await qrImg(d.page).count()) > 0;
    await h.be(async () => (await hasQr(b)) || (await hasQr(c)), true, 60_000);
    const [win, lose] = (await hasQr(b)) ? [b, c] : [c, b];
    await h.see(h.txt(a.page, "Details sent"), 60_000);
    await h.cnt(lose.page.getByTestId("bank-payment-fields"), 0);
    await h.cnt(qrImg(lose.page), 0);
    await h.see(
      h.txt(lose.page, "Someone else accepted the offer first", false),
      60_000,
    );
    await expect(
      h.txt(lose.page, "Waiting for bank details.", false),
    ).toBeHidden();
    await h.snap(info, "losing recipient", lose.page);
    expect(await readSpd(a.page)).toContainEqual(
      expect.objectContaining({
        offerId,
        pin: { delivered: true, peer: h.npubToHex(win.identity.npub) },
      }),
    );
    await win.page.getByRole("button", { name: "Payment details" }).click();
    const fields = win.page.getByTestId("bank-payment-fields");
    for (const s of [qr.SPD_ACCOUNT, qr.SPD_VARIABLE_SYMBOL, qr.SPD_MESSAGE])
      await h.has(fields, s);
    const px = await qrImg(win.page)
      .locator("svg")
      .evaluate(async (el) => {
        const img = Object.assign(new Image(), {
          src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(el))}`,
        });
        await img.decode();
        const c = Object.assign(document.createElement("canvas"), {
          width: img.naturalWidth + 64,
          height: img.naturalHeight + 64,
        });
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 32, 32);
        const d = ctx.getImageData(0, 0, c.width, c.height);
        return { data: Array.from(d.data), width: d.width, height: d.height };
      });
    expect(
      jsQR(new Uint8ClampedArray(px.data), px.width, px.height)?.data,
    ).toBe(qr.SPD_PAYLOAD);
    const paid = win.page.getByRole("button", { name: "I paid" });
    await expect(paid).toBeEnabled();
    await paid.click();
    await h.see(h.txt(win.page, "Waiting for your sats", false), 60_000);
    const blobs = new Map<string, Buffer>();
    for (const p of [win.page, a.page]) await h.stubBlossom(p, blobs);
    await h.pickFile(win.page, h.btn(win.page, "Attach confirmation", false), {
      name: "confirmation.png",
      mimeType: "image/png",
      buffer: await h.makeTestPng(win.page, "#2ecc71"),
    });
    await h.see(h.txt(win.page, "Payment confirmation"));
    await h.be(() => blobs.size, 1, 30_000);
    await h.open(
      a.page,
      `chat/${encodeURIComponent(chatByNpub.get(win.identity.npub)!)}`,
    );
    await h.imgLoaded(a.page.locator('[aria-label="Open image"] img'), 60_000);
    const settle = a.page.getByRole("button", { name: "Mark done" });
    await h.see(settle, 60_000);
    const offerCard = a.page
      .getByTestId("chat-bank-payment-offer-card")
      .filter({ has: settle });
    await h.see(offerCard.getByRole("button", { name: "Details" }));
    await expect(
      a.page.getByText("Camera not available.", { exact: true }),
    ).toBeHidden();
    await h.snap(info, "mark payment done", offerCard);
    await h.open(win.page, "wallet");
    await expect(settle).toBeEnabled();
    await settle.click();
    await h
      .poll(() => h.bal(win.page))
      .toBeGreaterThanOrEqual(h.FIXTURE_AMOUNT_SAT - 2);
    const rx = await h.bal(win.page);
    expect(rx).toBeLessThanOrEqual(h.FIXTURE_AMOUNT_SAT);
    expect(rx).toBeGreaterThanOrEqual(h.FIXTURE_AMOUNT_SAT - 2);
    await h.open(a.page, "wallet");
    expect(100 - (await h.bal(a.page))).toBeGreaterThanOrEqual(
      h.FIXTURE_AMOUNT_SAT,
    );
    await h.eq(() => readSpd(a.page), [], 60_000);
  },
);
