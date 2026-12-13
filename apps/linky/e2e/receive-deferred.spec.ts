import { expect, type BrowserContext, type Page } from "@playwright/test";
import {
  fundToken,
  mintUrl,
} from "../../../packages/linkshu/tests/integration/helpers";
import * as h from "./helpers";
import { isNostrRelay } from "./helpers/stack";

const cutMint = (ctx: BrowserContext) =>
  ctx.route(`${mintUrl}/**`, (r) => r.abort("connectionrefused"));
const mintChoice = (p: Page) =>
  h.tid(p, "mint-choice").filter({ hasText: new URL(mintUrl).host });
const pending = (p: Page) => h.tid(p, "wallet-pending");
const pasteBad = async (p: Page, tok: string) => {
  await h.open(p, "wallet/token/new");
  await h.shown(p.locator("textarea")).fill(tok);
  await h.see(h.txt(p, "The mint is unreachable. The token is saved", false));
};
const discard = async (p: Page, warn = false) => {
  await h.tap(p, "Discard", false);
  const dlg = h.dlg(p, "Discard this token?");
  if (warn) await h.has(dlg, "21 sat was never received");
  await dlg.getByRole("button", { name: "Discard" }).click();
  if (warn) await h.cnt(dlg, 0);
};

h.test(
  "a token waiting for its mint can be discarded, and another resumes when the mint answers",
  async ({ bootAccount: boot }) => {
    const { context, page: p } = await boot("A", {
      setup: (pg) =>
        pg.addInitScript(() =>
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText: async (t: string) =>
                Reflect.set(window, "e2eClipboard", t),
            },
          }),
        ),
    });
    const [discarded, resumed] = await Promise.all([
      fundToken(21),
      fundToken(13),
    ]);
    await cutMint(context);
    await pasteBad(p, discarded);
    await h.eq(() => h.opRows(p), [["deferredReceive", "pending"]]);
    await h.open(p, "advanced/mints");
    const mp = mintChoice(p).getByTestId("mint-pending");
    await h.teq(mp, "21 sat pending");
    await p.reload();
    await h.teq(mp, "21 sat pending");
    await h.open(p, "wallet");
    await h.teq(pending(p), "21 sat pending");
    expect(await h.bal(p)).toBe(0);
    await pending(p).click();
    await h.see(h.txt(p, "Waiting for the mint", false));
    await h.tap(p, "Copy token", false);
    await h.be(
      () => p.evaluate(() => Reflect.get(window, "e2eClipboard")),
      discarded,
    );
    await discard(p, true);
    await h.cnt(h.txt(p, "Waiting for the mint", false), 0);
    await h.eq(() => h.opRows(p), [["deferredReceive", "done"]]);
    await h.open(p, "wallet");
    await h.cnt(pending(p), 0);
    await pasteBad(p, resumed);
    await h.open(p, "wallet");
    await h.teq(pending(p), "13 sat pending");
    await context.unroute(`${mintUrl}/**`);
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    await h.poll(() => h.bal(p)).toBeGreaterThan(10);
    expect(await h.bal(p)).toBeLessThanOrEqual(13);
    await h.eq(
      async () => (await h.opRows(p)).sort(),
      [
        ["deferredReceive", "done"],
        ["deferredReceive", "done"],
        ["receive", "done"],
      ],
    );
    await h.cnt(pending(p), 0);
    await h.open(p, "advanced/mints");
    await h.has(mintChoice(p), /\d+ sat/);
    await h.cnt(mintChoice(p).getByTestId("mint-pending"), 0);
  },
);

h.test(
  "a token discarded on one device stays discarded when another device replays its message",
  async ({ bootAccount: boot }) => {
    const [a, b] = await h.pair(boot);
    await h.open(a.page, "wallet");
    await h.fund(a.page, 100);
    await cutMint(b.context);
    await h.sendTokenInChat(a.page, 21);
    await h.open(b.page, "wallet");
    await h.teq(pending(b.page), "21 sat pending", 60_000);
    await pending(b.page).click();
    await discard(b.page);
    await h.eq(() => h.opRows(b.page), [["deferredReceive", "done"]]);
    let held: Array<() => void> | null = [];
    const calls: string[] = [];
    const r = await boot("B again", {
      identity: b.identity,
      setup: async (p, ctx) => {
        await ctx.routeWebSocket(isNostrRelay, (ws) => {
          const srv = ws.connectToServer();
          ws.onMessage((m) =>
            held === null ? srv.send(m) : held.push(() => srv.send(m)),
          );
        });
        p.on("request", (req) => {
          const path = new URL(req.url()).pathname;
          if (path === "/v1/checkstate" || path === "/v1/swap")
            calls.push(path);
        });
      },
    });
    await h.eq(() => h.opRows(r.page), [["deferredReceive", "done"]], 60_000);
    b.errors.assertClean();
    await b.context.close();
    const q = held ?? [];
    held = null;
    q.forEach((send) => send());
    await h.open(r.page, "contacts");
    await h.cards(r.page).first().click({ timeout: 60_000 });
    await h.see(
      r.page
        .getByTestId("cashu-token-pill")
        .and(r.page.getByLabel(/already spent/)),
      60_000,
    );
    // eslint-disable-next-line no-restricted-properties -- proves no late re-receive follows the spent mark
    await r.page.waitForTimeout(3_000);
    await h.open(r.page, "wallet");
    expect(await h.opRows(r.page)).toEqual([["deferredReceive", "done"]]);
    expect(await h.bal(r.page)).toBe(0);
    await h.cnt(pending(r.page), 0);
    expect(calls).toEqual([]);
  },
);
