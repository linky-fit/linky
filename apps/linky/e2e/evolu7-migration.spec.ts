import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import * as h from "./helpers";

const evolu7Dist = process.env.LINKY_E2E_EVOLU7_DIST;
test.skip(!evolu7Dist, "LINKY_E2E_EVOLU7_DIST names no Evolu 7 build");
test.use({
  serviceWorkers: "block",
  viewport: h.MOBILE_VIEWPORT,
  launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] },
});
const serveOld = async (p: Page, origin: string) => {
  const dist = evolu7Dist ?? "";
  const match = (u: URL) => u.origin === origin;
  await p.route(match, async (rt) => {
    const pathname = new URL(rt.request().url()).pathname;
    const file = path.join(dist, pathname === "/" ? "index.html" : pathname);
    const body = await readFile(file).catch(() =>
      readFile(path.join(dist, "index.html")),
    );
    await rt.fulfill({
      body,
      contentType: h.MIME[path.extname(file)] ?? "text/html",
    });
  });
  return () => p.unroute(match);
};
const oldDirs = (p: Page) =>
  p.evaluate(async () => {
    const names: string[] = [];
    // @ts-expect-error OPFS FileSystemDirectoryHandle.keys() is not in TS's DOM lib yet
    for await (const n of (await navigator.storage.getDirectory()).keys())
      names.push(n);
    return names.filter((n) => /^\.linky-(?:[0-9a-f]{8}|anon)$/.test(n));
  });
const openCtx = async (
  ctx: BrowserContext,
  label: string,
  id: h.SeedIdentity,
  relay = false,
) => {
  const page = await ctx.newPage();
  const errors = h.watchAppErrors(page, label);
  await h.prep(page, id);
  if (!relay) await h.setRelays(page);
  return { page, errors };
};

test("an account's contacts, messages and wallet move from Evolu 7", async ({
  browser,
}, info) => {
  const baseURL = info.project.use.baseURL ?? "";
  const ctx = await browser.newContext({ baseURL });
  try {
    const { page: p, errors } = await openCtx(
      ctx,
      "seed login",
      await h.mkId(),
    );
    const stopOld = await serveOld(p, new URL(baseURL).origin);
    const msg = "Written by Evolu 7";
    await h.go(p, "wallet");
    await h.see(p.getByLabel("Available balance"));
    await h.releaseTopUp(p, 210);
    await h.eqBal(p, 210);
    await h.releaseAddContact(p, (await h.mkId()).npub);
    await h.releaseChat(p, msg);
    expect(await oldDirs(p)).toHaveLength(1);
    const other = await ctx.newPage();
    await h.go(other, "wallet");
    await h.see(h.hdg(other, "Linky is open in another tab"));
    await h.snap(info, "another tab", other);
    await other.close();
    await stopOld();
    let releaseWorker = () => {};
    await p.route(h.EVOLU_WORKER_BUNDLE, async (rt) => {
      await new Promise<void>((r) => (releaseWorker = r));
      await rt.continue();
    });
    await p.reload();
    await h.see(p.getByRole("status").filter({ hasText: "Moving your data" }));
    await h.snap(info, "moving data", p);
    releaseWorker();
    await h.expectThisBuild(p);
    await p.unroute(h.EVOLU_WORKER_BUNDLE);
    await h.go(p, "contacts");
    await h.cnt(h.savedContactRows(p), 1);
    await h.savedContactRows(p).click();
    await h.hasBubble(p, msg);
    await h.go(p, "wallet");
    await h.eqBal(p, 210);
    await h.eq(() => oldDirs(p), []);
    await h.expectNoBootErrorPanel(p, "seed login");
    await h.cnt(h.hdg(p, "The app failed to start"), 0);
    await p.reload();
    await h.eqBal(p, 210);
    errors.assertClean();
  } finally {
    await ctx.close();
  }
});

test("an Evolu 7 device and an Evolu 8 device of one account sync through the relay", async ({
  browser,
}, info) => {
  const baseURL = info.project.use.baseURL ?? "";
  const id = await h.mkId();
  const ctxs = await Promise.all(
    [0, 1].map(() => browser.newContext({ baseURL })),
  );
  try {
    const [old, cur] = await Promise.all([
      openCtx(ctxs[0], "Evolu 7", id, true),
      openCtx(ctxs[1], "Evolu 8", id, true),
    ]);
    await serveOld(old.page, new URL(baseURL).origin);
    await h.releaseAddContact(old.page, (await h.mkId()).npub);
    await h.go(cur.page, "contacts");
    await h.cnt(h.savedContactRows(cur.page), 1);
    await h.addC(cur.page, (await h.mkId()).npub);
    await h.go(old.page, "contacts");
    await h.cnt(old.page.locator("[data-guide='contact-card']"), 2);
    cur.errors.assertClean();
  } finally {
    for (const c of ctxs) await c.close();
  }
});
