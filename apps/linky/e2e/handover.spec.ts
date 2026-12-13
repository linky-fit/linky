import {
  expect,
  test,
  type Page,
  type Response,
  type Route,
  type WebSocketRoute,
} from "@playwright/test";
import { Schema as S } from "effect";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  mintUrl,
  targetMintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";
import { EVOLU_RELAY_URL } from "./helpers/stack";

const releaseDist = process.env.LINKY_E2E_RELEASE_DIST;
test.skip(!releaseDist && !process.env["CI"], "LINKY_E2E_RELEASE_DIST unset");
test.use({
  viewport: h.MOBILE_VIEWPORT,
  launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] },
});
const Amts = S.Array(S.Struct({ amount: S.Number }));
const sum = (xs: ReadonlyArray<{ readonly amount: number }>) =>
  xs.reduce((a, b) => a + b.amount, 0);
const SwapReq = S.Struct({ inputs: Amts, outputs: Amts });
const MeltReq = S.Struct({ quote: S.String, inputs: Amts });
const MeltChg = S.Struct({ change: S.optional(S.NullOr(Amts)) });
const Melts = S.Array(
  S.Struct({
    status: S.String,
    quoteId: S.NullOr(S.String),
    heldProofs: S.Number,
  }),
);
const swDoc = async (load: Promise<Response | null>, m: string, l: string) => {
  const res = await load;
  expect(res?.fromServiceWorker(), `${l}: SW`).toBe(true);
  expect(await res?.text(), `${l}: build`).toContain(m);
};
const melts = async (p: Page) =>
  S.decodeUnknownSync(Melts)(
    await p.evaluate(() => __linkyE2E?.melts() ?? null),
  );
const isRelAsset = (e: string) => {
  const [b, p = ""] = e.split(" ");
  return (
    b === "head" &&
    p.startsWith("/assets/") &&
    existsSync(path.join(releaseDist ?? "", p))
  );
};

test("a device of the released build switches to this one and back without losing its data or a payment in flight", async ({
  browser,
}, info) => {
  test.setTimeout(600_000);
  expect(releaseDist, "LINKY_E2E_RELEASE_DIST").toBeTruthy();
  const headUrl = info.project.use.baseURL ?? "";
  const origin = await h.startHandoverOrigin(releaseDist ?? "", headUrl);
  const relay = await h.startSwitchableRelay(EVOLU_RELAY_URL);
  const [ctx, ctx2] = await Promise.all([
    browser.newContext({
      baseURL: origin.url,
      serviceWorkers: "allow",
      viewport: h.MOBILE_VIEWPORT,
    }),
    browser.newContext({
      baseURL: headUrl,
      serviceWorkers: "block",
      viewport: h.MOBILE_VIEWPORT,
    }),
  ]);
  try {
    const [id, peer] = await Promise.all([h.mkId(), h.mkId()]);
    const p = await ctx.newPage();
    const errors = h.watchAppErrors(p, "device");
    const csp: string[] = [];
    p.on("console", (m) => {
      if (
        /Content Security Policy|Refused to (load|execute|connect)/.test(
          m.text(),
        )
      )
        csp.push(m.text());
    });
    await h.prep(p, id);
    await h.setRelays(p, relay.url);
    let [holdTop, holdMelt] = [false, false];
    let meltQ: string | null = null;
    let meltIn = 0;
    let swapFees: number | null = null;
    let onMelt = () => {};
    const meltPaid = new Promise<void>((r) => (onMelt = r));
    const socks = new Set<WebSocketRoute>();
    const onRel = async () => !(await h.runsThisBuild(p));
    await ctx.route(`${mintUrl}/v1/mint/quote/bolt11/*`, async (rt) => {
      if (rt.request().method() !== "GET" || !holdTop || !(await onRel()))
        return rt.continue();
      const res = await rt.fetch().catch(() => null);
      if (!res) return rt.abort();
      await rt.fulfill({
        response: res,
        json: { ...Object(await res.json()), state: "UNPAID", paid: false },
      });
    });
    await ctx.route(`${mintUrl}/v1/melt/quote/bolt11/*`, async (rt) =>
      holdMelt && (await onRel()) ? rt.abort() : rt.continue(),
    );
    await ctx.route(`${mintUrl}/v1/swap`, async (rt) => {
      if (swapFees !== null) {
        const s = S.decodeUnknownSync(SwapReq)(rt.request().postDataJSON());
        swapFees += sum(s.inputs) - sum(s.outputs);
      }
      await rt.continue();
    });
    await ctx.route(`${mintUrl}/v1/melt/bolt11`, async (rt: Route) => {
      if (meltQ !== null) return rt.continue();
      const m = S.decodeUnknownSync(MeltReq)(rt.request().postDataJSON());
      meltQ = m.quote;
      meltIn = sum(m.inputs);
      holdMelt = true;
      await rt.fetch();
      onMelt();
    });
    await ctx.routeWebSocket(
      `${mintUrl.replace(/^http/, "ws")}/v1/ws`,
      async (ws) => {
        socks.add(ws);
        if (!holdTop || !(await onRel())) ws.connectToServer();
      },
    );
    const msg = "Written by the released build while the relay was down";
    const pay = await h.mintQuote(targetMintUrl, 30);
    await h.go(p, "wallet");
    await h.waitForNetworkReady(p);
    expect(await h.runsThisBuild(p)).toBe(false);
    await h.releaseTopUp(p, 300);
    await h.eqBal(p, 300);
    relay.setReachable(false);
    await h.releaseAddContact(p, peer.npub);
    await h.releaseChat(p, msg);
    await h.go(p, "wallet");
    await p.locator("[data-guide='wallet-send']").click();
    await h.tap(p, "Issue");
    await p.waitForURL(/#wallet\/token\/emit$/);
    await h.typeAmount(p, 20);
    await h.tap(p, "Issue");
    await p.waitForURL(/#wallet\/token\/(?!emit)[^/]+$/);
    await h.go(p, "wallet");
    await h.eqBal(p, 279);
    holdTop = true;
    for (const s of socks) await s.close();
    const lateQ = await h.releaseTopUp(p, 50);
    await h.be(() => h.quoteState(mintUrl, "mint", lateQ), "PAID", 30_000);
    swapFees = 0;
    await h.go(p, "wallet");
    await p.locator("[data-guide='wallet-send']").click();
    await h.tap(p, "Type recipient", false);
    await p.getByPlaceholder("Address or invoice").fill(pay.request);
    await h.tap(p, "Continue", false);
    await meltPaid;
    expect(await h.quoteState(mintUrl, "melt", meltQ ?? "")).toBe("PAID");
    expect(await h.quoteState(targetMintUrl, "mint", pay.quote)).toBe("PAID");
    await h.go(p, "wallet");
    const inFlight = 279 - swapFees - meltIn;
    await h.eqBal(p, inFlight);
    expect(origin.notFound).toEqual([]);
    await h.snap(info, "released before switch", p);
    expect(await h.swCtrl(p)).toBe(true);
    origin.serve("head");
    await swDoc(p.goto("/"), "/assets/index-", "first load");
    const upd = h.btn(p, "Update");
    await h.be(
      async () => (await h.runsThisBuild(p)) || (await upd.isVisible()),
      true,
      90_000,
    );
    if (!(await h.runsThisBuild(p))) await upd.click();
    await h.expectThisBuild(p);
    await swDoc(p.goto("/"), "/_expo/static/js/web/", "post switch");
    await h.expectThisBuild(p);
    expect(await h.callHook(p, "npub")).toBe(id.npub);
    expect(await h.ls(p, "linky.nostr_nsec")).toBe(id.nsec);
    expect(
      await p.evaluate(
        async () =>
          (await navigator.serviceWorker.getRegistration())?.active
            ?.scriptURL ?? null,
      ),
    ).toBe(`${origin.url}/sw.js`);
    await h.go(p, "contacts");
    await h.cnt(h.savedContactRows(p), 1);
    await h.savedContactRows(p).click();
    await h.hasBubble(p, msg);
    await h.go(p, "wallet");
    const bySt = async (st: string) =>
      (await melts(p)).filter((m) => m.status === st);
    await h.be(
      async () =>
        (await bySt("paid")).filter((m) => m.quoteId === meltQ).length,
      1,
      90_000,
    );
    await h.be(async () => (await bySt("pending")).length, 0);
    expect((await melts(p)).reduce((a, m) => a + m.heldProofs, 0)).toBe(0);
    await h.be(() => h.quoteState(mintUrl, "mint", lateQ), "ISSUED", 90_000);
    expect(await h.quoteState(mintUrl, "melt", meltQ ?? "")).toBe("PAID");
    const mRes = await (
      await fetch(`${mintUrl}/v1/melt/quote/bolt11/${meltQ ?? ""}`)
    ).json();
    const headBal =
      inFlight + sum(S.decodeUnknownSync(MeltChg)(mRes).change ?? []) + 50;
    await h.eqBal(p, headBal);
    await p.goto("/wallet/tokens");
    await h.cnt(
      h.visible(p, "cashu-transfer-row").filter({ hasText: "20" }),
      1,
    );
    relay.setReachable(true);
    const other = await ctx2.newPage();
    await h.prep(other, id);
    await h.go(other, "contacts");
    await h.cnt(h.savedContactRows(other), 1, 90_000);
    await h.savedContactRows(other).click();
    await h.see(h.bubbles(other).filter({ hasText: msg }), 60_000);
    await other.close();
    expect(csp).toEqual([]);
    await h.expectNoBootErrorPanel(p, "this build");
    await h.cnt(h.hdg(p, "The app failed to start"), 0);
    expect(await h.ss(p, "linky.boot.shell_recovery_at.v1")).toBeNull();
    expect(origin.notFound.filter((e) => !isRelAsset(e))).toEqual([]);
    await p.goto("/");
    await p.reload();
    await h.expectThisBuild(p);
    await h.eqBal(p, headBal);
    await p.goto("/wallet/history");
    await h.expectThisBuild(p);
    expect(await h.swCtrl(p)).toBe(true);
    origin.serve("release");
    await swDoc(p.reload(), "/_expo/static/js/web/", "first rollback load");
    await h.be(
      async () =>
        !(await h.runsThisBuild(p)) && new URL(p.url()).pathname === "/",
      true,
      90_000,
    );
    await h.waitForNetworkReady(p);
    expect(await h.ls(p, "linky.nostr_nsec")).toBe(id.nsec);
    await h.eqBal(p, headBal);
    await h.go(p, "contacts");
    const cs = p.locator("[data-guide='contact-card']");
    await h.cnt(cs, 1);
    await cs.first().click();
    await h.see(p.getByTestId("chat-bubble").filter({ hasText: msg }));
    await swDoc(p.goto("/"), "/assets/index-", "post rollback");
    expect(origin.notFound.filter((e) => !isRelAsset(e))).toEqual([
      "release /wallet/history",
    ]);
    errors.assertClean();
  } finally {
    await Promise.all([
      ctx.close(),
      ctx2.close(),
      relay.close(),
      origin.close(),
    ]);
  }
});
