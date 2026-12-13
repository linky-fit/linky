import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { nip19 } from "nostr-tools";
import * as Helpe from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";
test.use({
  viewport: h.MOBILE_VIEWPORT,
  serviceWorkers: "block",
  ignoreHTTPSErrors: true,
});
const enterAmt = async (p: Page, n: number) => (
  await h.tap(p, "Clear form"),
  h.typeAmount(p, n)
);
const setDefaultMint = async (p: Page, mint: string) => {
  await h.open(p, "advanced/mints/new");
  await h.shown(p.getByLabel("Mint URL")).fill(mint);
  await h.tap(p, "Add");
  await h.see(
    h.tid(p, "mint-detail-badges").getByText("Default", { exact: true }),
  );
};
const rxDone = async (p: Page) =>
  (await h.opRows(p)).filter(([k, s]) => k === "receive" && s === "done")
    .length;
const att = (i: TestInfo, n: string, b: string, c = "application/json") =>
  i.attach(n, { body: b, contentType: c });
const withExt = async (
  p: Page,
  id: h.SeedIdentity,
  fn: (ext: h.ExternalWallet) => Promise<void>,
) => {
  const ext = new h.ExternalWallet();
  await ext.start(h.NOSTR_RELAY_URL);
  try {
    await h.prep(p, id);
    await fn(ext);
  } finally {
    await ext.close();
  }
};
for (const sc of [
  {
    name: "2 non-default mint first",
    mints: [Helpe.mintUrl, Helpe.targetMintUrl],
    both: true,
  },
  {
    name: "3 Lightning through a new mint",
    mints: [Helpe.targetMintUrl],
    ln: true,
  },
] as const) {
  test(`external wallet: ${sc.name}`, async ({ page: p }, info) => {
    await withExt(p, await h.mkId(), async (ext) => {
      const pubRelays = new Map<string, Set<string>>();
      p.on("websocket", (ws) => {
        const r = ws.url().replace(/\/$/, "");
        if (r !== h.NOSTR_RELAY_URL && r !== ext.relayUrl) return;
        ws.on("framesent", ({ payload }) => {
          const f: unknown = JSON.parse(String(payload));
          const ev: unknown =
            Array.isArray(f) && f[0] === "EVENT" ? f[1] : null;
          if (
            !ev ||
            typeof ev !== "object" ||
            !("id" in ev) ||
            typeof ev.id !== "string"
          )
            return;
          pubRelays.set(ev.id, (pubRelays.get(ev.id) ?? new Set()).add(r));
        });
      });
      await h.importToken(p, await Helpe.fundToken(128, Helpe.mintUrl));
      if ("both" in sc) {
        await h.importToken(p, await Helpe.fundToken(64, Helpe.targetMintUrl));
        await h.open(
          p,
          `advanced/mint/${encodeURIComponent(Helpe.targetMintUrl)}`,
        );
        const bal = h.lbl(p, "Balance");
        await h.has(bal, "63");
        await setDefaultMint(p, Helpe.mintUrl);
        await h.has(bal, "127");
      }
      if ("ln" in sc) {
        const [src, dst] = await Promise.all([
          Helpe.loadMintWallet(Helpe.mintUrl),
          Helpe.loadMintWallet(Helpe.targetMintUrl),
        ]);
        const q = await src.createMeltQuoteBolt11(
          (await dst.createMintQuoteBolt11(4)).request,
        );
        const r = await src.meltProofsBolt11(
          q,
          await Helpe.fundProofs(32, Helpe.mintUrl),
        );
        test.skip(
          r.quote.state !== "PAID",
          `cross-mint melt: ${r.quote.state}`,
        );
      }
      const amt = 8;
      const enc = ext.request({ amount: amt, mints: [...sc.mints] });
      await att(info, "external-request.txt", enc, "text/plain");
      await h.open(p, "wallet/pay");
      await h.visible(p, "manual-pay-input").fill(enc);
      await h.clk(p, "manual-pay-continue");
      if ("ln" in sc)
        await h.see(
          h.txt(
            p,
            `Pay through ${new URL(Helpe.targetMintUrl).host}? It will be added to your mints.`,
          ),
        );
      const send = h
        .dlg(p, "Confirm payment")
        .getByRole("button", { name: "Pay", exact: true });
      const msgs = () => ext.inbox.filter((m) => m.content.startsWith("{"));
      await expect
        .poll(async () => msgs().length + (await send.count()))
        .toBeGreaterThan(0);
      if (await send.count()) await send.click();
      await h.eq(() => ext.errors, []);
      await h.poll(() => msgs().length).toBeGreaterThan(0);
      const hit = msgs()[0]!;
      await att(info, "observed-payment.json", hit.content);
      const res = await ext.validateAndRedeem(hit.content, enc, amt);
      await att(info, "redemption.json", JSON.stringify(res));
      expect
        .soft(res.mint)
        .toBe("both" in sc ? Helpe.targetMintUrl : sc.mints[0]);
      for (const r of [ext.relayUrl, h.NOSTR_RELAY_URL])
        await h.be(() => pubRelays.get(hit.wrapId)?.has(r), true);
      expect(
        res.redeemed,
        `face=${res.face}, fee=${res.fee}`,
      ).toBeGreaterThanOrEqual(amt);
    });
  });
}
test("external wallet: 7 Linky QR and conversation requests, 8 bare token, 9 wrong id", async ({
  page: p,
}, info) => {
  const id = await h.mkId();
  const pub = h.npubToHex(id.npub);
  const inboxReady = h.watchNostrInbox(p, id.npub);
  await withExt(p, id, async (ext) => {
    await p.addInitScript(() =>
      localStorage.setItem("linky.receive_method.v1", "cashu"),
    );
    await p.routeWebSocket(
      (u) => u.port === new URL(Helpe.mintUrl).port,
      (s) => s.close(),
    );
    await p.route("**/v1/mint/quote/bolt11/*", async (rt) => {
      const response = await rt.fetch();
      await rt.fulfill({
        response,
        json: { ...(await response.json()), state: "UNPAID", paid: false },
      });
    });
    await h.go(p, "wallet");
    await h.see(p.getByLabel("Available balance"));
    await inboxReady();
    await setDefaultMint(p, Helpe.targetMintUrl);
    await setDefaultMint(p, Helpe.mintUrl);
    const cid = await h.addC(p, nip19.npubEncode(ext.pubkey));
    await h.open(p, "wallet/topup");
    await enterAmt(p, 8);
    await p.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (t: string) =>
            sessionStorage.setItem("test.nut18.clip", t),
        },
      }),
    );
    await h.clk(p, "topup-show-invoice");
    await h.tid(p, "topup-invoice-copy").click();
    const copied = await h.ss(p, "test.nut18.clip");
    expect(copied).toMatch(/^creqA/);
    const exp = {
      amount: 8,
      pubkey: pub,
      mints: [Helpe.mintUrl, Helpe.targetMintUrl],
      relay: h.NOSTR_RELAY_URL,
    };
    const req = ext.decodeLinkyRequest(copied!, exp);
    await att(
      info,
      "linky-request.json",
      JSON.stringify(req.toRawRequest(), (_k, v) =>
        typeof v === "bigint" ? Number(v) : v,
      ),
    );
    const checkMatch = async (
      r: typeof req,
      base: number,
      open: () => Promise<void>,
    ) => {
      await ext.sendText(
        pub,
        [h.NOSTR_RELAY_URL],
        await Helpe.fundToken(9, Helpe.mintUrl),
      );
      await h.be(() => rxDone(p), base + 1);
      await open();
      await ext.pay(r, `wrong-${r.id}`);
      await h.be(() => rxDone(p), base + 2);
      await open();
      await ext.pay(r);
    };
    await checkMatch(req, 0, async () => {
      await h.see(h.tid(p, "topup-invoice-qr"));
      await h.at(p, "wallet/topup/invoice");
    });
    await h.at(p, "wallet");
    await h.eqBal(p, 24);
    await h.open(p, `chat/${cid}`);
    await h.clk(p, "chat-request");
    await enterAmt(p, 8);
    await h.clk(p, "pay-send");
    const creqs = () => ext.inbox.filter((m) => m.content.startsWith("creqA"));
    await h.be(() => creqs().length, 1);
    const chatReq = ext.decodeLinkyRequest(creqs()[0]!.content, exp);
    const card = h.tid(p, "chat-payment-request-card");
    await h.attr(card, "data-status", "requested");
    await checkMatch(chatReq, 3, () =>
      h.attr(card, "data-status", "requested"),
    );
    await h.attr(card, "data-status", "paid");
    await h.wBal(p, 48);
  });
});
