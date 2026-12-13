import * as Cashu from "@cashu/cashu-ts";
import { MintUrl } from "@linky-fit/linkshu";
import { cashuProofIdFor } from "@linky-fit/linksync";
import * as CoreE2e from "@linky-fit/linky-core/e2e";
import type { Lang } from "@linky-fit/linky-core/i18n/index";
import * as slip from "@linky-fit/linky-core/utils";
import {
  test as base,
  type BrowserContext as Ctx,
  expect,
  type Locator as L,
  type Page as P,
  type TestInfo,
} from "@playwright/test";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Option, Schema as S } from "effect";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { connect, createServer as createTcp, type Socket } from "node:net";
import path from "node:path";
import * as nt from "nostr-tools";
import { unwrapEvent, wrapEvent } from "nostr-tools/nip59";
import { SimplePool } from "nostr-tools/pool";
import { Relay } from "nostr-tools/relay";
import * as LH from "../../../packages/linkshu/tests/integration/helpers";
import type { LinkyExpoE2eHooks } from "../src/e2e/hooks";
// scripts/e2e.sh moves the stack's ports per checkout; mint URLs come from linkshu helpers.
const envPort = (k: string, d: number) => process.env[k] ?? d;
export const NOSTR_RELAY_URL = `ws://localhost:${envPort("LINKY_E2E_NOSTR_PORT", 7777)}`;
export const EVOLU_RELAY_URL = `ws://localhost:${envPort("LINKY_E2E_EVOLU_PORT", 4001)}`;
export const EVOLU_QUOTA_RELAY_URL = `ws://localhost:${envPort("LINKY_E2E_EVOLU_QUOTA_PORT", 4002)}`;
export const isNostrRelay = (u: string | URL) =>
  String(u).replace(/\/$/, "") === NOSTR_RELAY_URL;
const NPUBCASH_URL = `http://localhost:${envPort("LINKY_E2E_NPUBCASH_PORT", 3400)}`;
declare global {
  interface Window {
    __linkyE2E?: LinkyExpoE2eHooks;
  }
  var __linkyE2E: LinkyExpoE2eHooks | undefined;
}
export const MOBILE_VIEWPORT = { height: 844, width: 390 } as const;
export const LOAD_COUNTER_KEY = "e2e.loads";
export const FIXTURE_AMOUNT_SAT = 40;
export const MAIN_BUNDLE =
  /\/_expo\/static\/js\/web\/index-[^/]+\.js(?:\?.*)?$/;
export const EVOLU_WORKER_BUNDLE = /\/_expo\/static\/js\/web\/Db-[^/]+\.js$/;
export const MIME: Readonly<Record<string, string>> = Object.fromEntries(
  ".html:text/html,.js:text/javascript,.mjs:text/javascript,.css:text/css,.wasm:application/wasm,.json:application/json,.map:application/json,.webmanifest:application/manifest+json,.svg:image/svg+xml,.png:image/png,.woff2:font/woff2,.txt:text/plain"
    .split(",")
    .map((x) => x.split(":")),
);
const CORS = { "Access-Control-Allow-Origin": "*" };
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const FATAL_RE =
  /^(?:Boot failed at stage |ErrorBoundary caught:|\[linky\] post-mount)|Maximum update depth exceeded|SQLiteError/;
const RECOVERY_RE = /\[linky\]\[boot\] retrying after dev dynamic import/;
const NOISE_RE =
  /\[linky\]\[(?:pwa\] sw register error|scan\] getUserMedia failed)/;
const EK = {
  user: "linky.evoluServers.user.v1",
  disabled: "linky.evoluServers.disabled.v1",
  local: EVOLU_RELAY_URL,
  released: "e2e.evolu-released",
};
type Sx = string | RegExp;
type Fn<T> = () => T | Promise<T>;
type Row = Readonly<Record<string, unknown>>;
type FileArg = { name: string; mimeType: string; buffer: Buffer };
export interface SeedIdentity {
  cashuMnemonic: string;
  evoluMnemonic: string;
  npub: string;
  nsec: string;
  share: string;
}
export interface Device {
  context: Ctx;
  page: P;
  identity: SeedIdentity;
  errors: { assertClean: () => void };
  label: string;
  waitForInbox: () => Promise<void>;
}
interface BootOpts {
  baseURL?: string;
  identity?: SeedIdentity;
  hidden?: boolean;
  serviceWorkers?: "allow" | "block";
  clockAheadMs?: number;
  assets?: boolean;
  goto?: string | false;
  waitReady?: boolean;
  waitInbox?: boolean;
  swReady?: boolean;
  singleLoad?: boolean;
  blossom?: Map<string, Buffer>;
  login?: (p: P) => Promise<void>;
  setup?: (p: P, ctx: Ctx) => Promise<void>;
}
type BootFn = (label: string, opts?: BootOpts) => Promise<Device>;
const to = (t?: number) => (t ? { timeout: t } : undefined);
export const shown = (l: L) => l.filter({ visible: true });
export const visible = (p: P, i: string) =>
  p.locator(`[data-testid=${i}]:visible`);
export const tid = (p: P, id: string) => shown(p.getByTestId(id));
export const clk = (p: P, id: string) => visible(p, id).click();
export const btn = (p: P, name: Sx, exact = true) =>
  shown(p.getByRole("button", { name, exact }));
export const tap = (p: P, n: Sx, x = true) => btn(p, n, x).click();
export const lbl = (p: P, n: string) => shown(p.getByLabel(n, { exact: true }));
export const txt = (p: P, s: Sx, exact = true) =>
  shown(p.getByText(s, { exact }));
export const hdg = (p: P, name: string) => p.getByRole("heading", { name });
export const sw = (p: P, n: string) =>
  shown(p.getByRole("switch", { name: n }));
export const dlg = (p: P, n?: string) =>
  shown(p.getByRole("dialog", n ? { name: n } : undefined));
export const see = (l: L, t?: number) => expect(l).toBeVisible(to(t));
export const cnt = (l: L, n: number, t?: number) =>
  expect(l).toHaveCount(n, to(t));
export const has = (l: L, s: Sx, t?: number) =>
  expect(l).toContainText(s, to(t));
export const teq = (l: L, s: Sx, t?: number) => expect(l).toHaveText(s, to(t));
export const attr = (l: L, k: string, v: string) =>
  expect(l).toHaveAttribute(k, v);
export const poll = <T>(f: Fn<T>, t = 60_000) => expect.poll(f, { timeout: t });
export const eq = <T>(f: Fn<T>, v: T, t?: number) =>
  expect.poll(f, to(t)).toEqual(v);
export const be = <T>(f: Fn<T>, v: T, t?: number) =>
  expect.poll(f, to(t)).toBe(v);
export const bubbles = (p: P) => tid(p, "chat-bubble");
export const hasBubble = (p: P, s: Sx) =>
  see(bubbles(p).filter({ hasText: s }));
export const msgDir = (p: P, d: "in" | "out") =>
  p.locator(`[data-testid="chat-message"][data-direction="${d}"]`);
export const msgAct = (p: P, n: Sx) =>
  p.locator('[data-testid="message-action"]:visible').filter({ hasText: n });
export const cards = (p: P) => shown(p.locator("[data-testid^=contact-row-]"));
export const savedContactRows = (p: P) => visible(p, "contact-row-saved");
export const unknownContactRows = (p: P) => visible(p, "contact-row-unknown");
export const availableProofs = (p: P) =>
  tid(p, "proof-section-title").filter({ hasText: "Available ·" });
export const nowSec = () => Math.floor(Date.now() / 1000);
export const ls = (p: P, k: string) =>
  p.evaluate((x) => localStorage.getItem(x), k);
export const ss = (p: P, k: string) =>
  p.evaluate((x) => sessionStorage.getItem(x), k);
export const swCtrl = (p: P) =>
  p.evaluate(() => !!navigator.serviceWorker.controller);
export const snap = async (i: TestInfo, n: string, t: P | L) =>
  i.attach(n, { body: await t.screenshot(), contentType: "image/png" });
export const pickFile = async (p: P, el: L, f: FileArg | FileArg[]) => {
  const fc = p.waitForEvent("filechooser");
  await el.click();
  await (await fc).setFiles(f);
};
export const imgLoaded = (loc: L, ms = 30_000) =>
  be(
    () =>
      loc.evaluateAll((xs) =>
        xs.some((el) => {
          const i =
            el instanceof HTMLImageElement ? el : el.querySelector("img");
          return Boolean(i?.complete && i.naturalWidth > 0);
        }),
      ),
    true,
    ms,
  );
export const seedStorageOnce = (
  p: P,
  s: string,
  items: Readonly<Record<string, string>>,
  mark = true,
) =>
  p.addInitScript(
    ([s, items, mark]) => {
      try {
        if (sessionStorage.getItem(s) === "1") return;
        if (mark) sessionStorage.setItem(s, "1");
        Object.assign(localStorage, items);
      } catch {
        /* ignore */
      }
    },
    [s, items, mark] as const,
  );
export const setBaseStorage = (p: P, lang: Lang = "en") =>
  p.addInitScript(
    ([lk, lang]) => {
      try {
        const k = "linky.test.base-storage-initialized";
        if (sessionStorage.getItem(k) !== "1") {
          localStorage.clear();
          sessionStorage.clear();
          sessionStorage.setItem(k, "1");
        }
        const n = +(sessionStorage.getItem(lk) ?? 0) + 1;
        sessionStorage.setItem(lk, String(n));
        Object.assign(localStorage, {
          "linky.lang": lang,
          "linky.display_currency.v1": "sat",
          "linky.display_allowed_currencies.v1": '["sat"]',
        });
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async () => {} },
        });
      } catch {
        /* ignore */
      }
    },
    [LOAD_COUNTER_KEY, lang] as const,
  );
export const prep = async (p: P, id?: SeedIdentity, assets = true) => {
  await setBaseStorage(p);
  if (id) await setSeedLoginStorage(p, id);
  await stubFiatRates(p);
  if (assets) await stubThirdPartyAssets(p);
};
export const expectSingleLoad = async (p: P, l: string) =>
  expect(await ss(p, LOAD_COUNTER_KEY), `[${l}] reloaded`).toBe("1");
export const waitForNetworkReady = (p: P) =>
  see(p.getByLabel("Available balance"), 60_000);
export const reload = async (p: P) => (
  await p.reload(),
  waitForNetworkReady(p)
);
export const relaunchApp = async (
  p: P,
  tgt: string,
  fn: () => Promise<void>,
) => {
  await p.evaluate((k) => sessionStorage.setItem(k, "0"), LOAD_COUNTER_KEY);
  await p.goto("about:blank");
  await fn();
  await p.goto(tgt);
  await waitForNetworkReady(p);
};
export const bal = async (p: P) => {
  const el = p.getByLabel("Available balance");
  await see(el);
  return Number((await el.innerText()).replace(/[^0-9]/g, "") || "0");
};
export const eqBal = (p: P, sat: number, ms = 60_000) =>
  be(() => bal(p), sat, ms);
export const wBal = async (p: P, sat: number) => (
  await open(p, "wallet"),
  eqBal(p, sat)
);
export const fund = async (p: P, sat: number) => (
  await topUp(p, sat),
  eqBal(p, sat)
);
export const ctab = async (p: P, n: number) => (
  await open(p, "contacts"),
  cnt(cards(p), n)
);
export const mkId = async (): Promise<SeedIdentity> => {
  const share = await slip.createSlip39Seed();
  if (!share) throw new Error("createSlip39Seed() returned null");
  const [k, evoluMnemonic, cashuMnemonic] = await Promise.all([
    slip.deriveNostrKeysFromSlip39(share),
    slip.deriveEvoluOwnerMnemonicFromSlip39(share, "meta", 0),
    slip.deriveCashuBip85MnemonicFromSlip39(share),
  ]);
  if (!k || !evoluMnemonic || !cashuMnemonic) throw new Error("derive failed");
  return { cashuMnemonic, evoluMnemonic, npub: k.npub, nsec: k.nsec, share };
};
export const setSeedLoginStorage = (p: P, id: SeedIdentity) =>
  seedStorageOnce(p, "linky.test.seed-login-written", {
    "linky.nostr_slip39_seed": id.share,
    "linky.nostr_nsec": id.nsec,
    "linky.initialMnemonic": id.evoluMnemonic,
    "linky.cashu_bip85_mnemonic": id.cashuMnemonic,
  });
export const setRandomIdentityStorage = (p: P) =>
  seedStorageOnce(p, "linky.test.rand-login", {
    "linky.nostr_nsec": nt.nip19.nsecEncode(nt.generateSecretKey()),
    "linky.initialMnemonic": generateMnemonic(wordlist, 128),
    "linky.pay_with_cashu": "1",
  });
export const setRelays = (p: P, user?: string, once = true) =>
  seedStorageOnce(
    p,
    once ? "e2e.relays" : EK.released,
    {
      ...(user ? { [EK.user]: JSON.stringify([user]) } : {}),
      [EK.disabled]: JSON.stringify([EK.local]),
    },
    once,
  );
export const holdEvoluRelay = (p: P, r: { readonly url: string }) =>
  setRelays(p, r.url, false);
export const releaseEvoluRelay = async (p: P) => {
  await p.evaluate((k) => {
    sessionStorage.setItem(k.released, "1");
    localStorage.removeItem(k.user);
    localStorage.removeItem(k.disabled);
  }, EK);
  await p.reload();
};
export const stubFiatRates = (p: P) => {
  const r = 2_500_000;
  return p.route("**/api.yadio.io/**", (rt) =>
    rt.fulfill({
      json: { BTC: { BRL: r, CHF: r, CZK: r, EUR: r, USD: r } },
      headers: CORS,
    }),
  );
};
export const stubThirdPartyAssets = async (p: P) => {
  await p.route(/api\.dicebear\.com|blossom\.primal\.net/, (r) =>
    r.fulfill({ body: PNG_1PX, contentType: "image/png", headers: CORS }),
  );
  await p.route("**/fonts.googleapis.com/**", (r) =>
    r.fulfill({ body: "", contentType: "text/css", headers: CORS }),
  );
};
export const stubBlossom = (p: P, blobs: Map<string, Buffer>) =>
  p.route("https://blossom.primal.net/**", async (rt) => {
    const req = rt.request();
    if (req.method() !== "PUT") {
      const b = blobs.get(req.url());
      return b
        ? rt.fulfill({ headers: CORS, body: b, contentType: "text/plain" })
        : rt.fallback();
    }
    const body = req.postDataBuffer();
    if (!body) throw new Error("Empty upload");
    const sha256 = createHash("sha256").update(body).digest("hex");
    const url = `https://blossom.primal.net/${sha256}`;
    blobs.set(url, body);
    return rt.fulfill({ headers: CORS, json: { url, sha256 } });
  });
export const stubLnurl = (
  t: P | Ctx,
  host: string,
  mint: string,
  onQ: (u: string, q: string) => void,
) =>
  t.route(`https://${host}/**`, async (rt) => {
    const u = new URL(rt.request().url());
    const ok = (json: unknown) => rt.fulfill({ headers: CORS, json });
    if (u.pathname === "/.well-known/nostr.json") return ok({ names: {} });
    const pm = u.pathname.match(/^\/\.well-known\/lnurlp\/([^/]+)$/);
    if (pm)
      return ok({
        tag: "payRequest",
        callback: `https://${host}/cb/${pm[1]}`,
        minSendable: 1_000,
        maxSendable: 100_000_000,
        metadata: JSON.stringify([["text/plain", `Pay ${pm[1]}`]]),
      });
    const cb = u.pathname.match(/^\/cb\/([^/]+)$/);
    if (!cb) return rt.fulfill({ headers: CORS, status: 404, body: "" });
    const q = await mintQuote(
      mint,
      Number(u.searchParams.get("amount")) / 1000,
    );
    onQ(cb[1], q.quote);
    return ok({ pr: q.request, routes: [] });
  });
export const makeTestPng = async (p: P, color: string, w = 64, h = 48) =>
  Buffer.from(
    await p.evaluate(
      ([color, w, h]) => {
        const c = Object.assign(document.createElement("canvas"), {
          width: w,
          height: h,
        });
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, w, h);
        return c.toDataURL("image/png").split(",")[1] ?? "";
      },
      [color, w, h] as const,
    ),
    "base64",
  );
export const watchAppErrors = (p: P, label: string) => {
  const errs: string[] = [];
  p.on("pageerror", (e) => errs.push(`[${label}] pageerror: ${e.message}`));
  p.on("console", (m) => {
    const t = m.text();
    if (t.includes("[linky]") && !NOISE_RE.test(t))
      console.log(`[${label}] ${t}`);
    if (RECOVERY_RE.test(t)) errs.push(`[${label}] boot recovery: ${t}`);
    else if (m.type() === "error" && FATAL_RE.test(t))
      errs.push(`[${label}] console.error: ${t}`);
  });
  return { assertClean: () => expect(errs, `faults on ${label}`).toEqual([]) };
};
export const expectNoBootErrorPanel = (p: P, l: string) =>
  expect(hdg(p, "Boot error"), l).toHaveCount(0);
export const routeOf = (p: P) => new URL(p.url()).pathname.slice(1);
export const routeMatch = (p: P, re: RegExp) =>
  expect.poll(() => routeOf(p)).toMatch(re);
export const go = (p: P, r: string) => p.goto(`/#${r}`);
export const callHook = (p: P, n: string, a?: string) =>
  p
    .evaluate(
      ([n, a]) => {
        const h: unknown = __linkyE2E;
        const fn: unknown =
          typeof h === "object" && h ? Reflect.get(h, n) : null;
        const r: unknown =
          typeof fn === "function" ? Reflect.apply(fn, h, [a]) : null;
        return typeof r === "string" || typeof r === "number" ? r : null;
      },
      [n, a] as const,
    )
    .catch(() => null);
export const expoRoutePath = async (p: P, r: string) => {
  let out: string | number | null = null;
  await be(
    async () => typeof (out = await callHook(p, "routePath", r)),
    "string",
  );
  return String(out);
};
export const at = (p: P, r: string) =>
  be(async () => {
    const exp = await callHook(p, "routePath", r);
    return typeof exp !== "string"
      ? `#${r}?`
      : routeOf(p) === exp
        ? r
        : routeOf(p);
  }, r);
export const open = async (p: P, r: string) => {
  if (p.url() === "about:blank") return void (await go(p, r));
  await expect
    .poll(async () => Number((await callHook(p, "shellMounts")) ?? 0))
    .toBeGreaterThan(0);
  await callHook(p, "navigate", r);
  await at(p, r);
};
export const runsThisBuild = (p: P) =>
  p.evaluate(() => typeof __linkyE2E === "object").catch(() => false);
export const expectThisBuild = (p: P, ms = 90_000) =>
  poll(
    async () => Number((await callHook(p, "shellMounts")) ?? 0),
    ms,
  ).toBeGreaterThan(0);
export const rows = (p: P, s: string, t: string): Promise<ReadonlyArray<Row>> =>
  p.evaluate(([s, t]) => __linkyE2E!.shardRows(s, t), [s, t] as const);
export const col = async (p: P, s: string, t: string, k: string) =>
  (await rows(p, s, t)).map((r) => r[k]);
export const appOwnerId = (p: P) => p.evaluate(() => __linkyE2E!.appOwnerId());
export const shardOwnerId = (p: P, s: string, i: number) =>
  p.evaluate(([s, i]) => __linkyE2E!.shardOwnerId(s, i), [s, i] as const);
export const syncOwnerIds = (p: P) =>
  p.evaluate(() => __linkyE2E!.syncOwnerIds());
export const isHydrated = (p: P) =>
  p.evaluate(() => __linkyE2E?.hydrated() ?? false);
export const createRowId = (p: P) => p.evaluate(() => __linkyE2E!.createId());
export const upsertRow = (p: P, t: string, r: Row, o: string) =>
  p.evaluate(([t, r, o]) => __linkyE2E!.upsert(t, r, o), [t, r, o] as const);
export const put = async (p: P, t: string, r: Row, o: string) =>
  upsertRow(p, t, { id: await createRowId(p), ...r }, o);
export const useOwners = (p: P, l: ReadonlyArray<string>) =>
  p.evaluate((xs) => __linkyE2E!.useOwners(xs), l);
export const shardIndexes = async (p: P): Promise<Record<string, unknown>> =>
  Object.fromEntries(
    (await rows(p, "meta", "shardPointer")).map((r) => [r.scope, r.index]),
  );
export const shardIndex = async (p: P, s: string) => {
  const v = (await shardIndexes(p))[s];
  return typeof v === "number" ? v : 0;
};
export const rotate = async (p: P, s: string) => (
  await open(p, "evolu-current-data"),
  tap(p, `Rotate ${s} shard`)
);
export const opRows = async (p: P) =>
  (await rows(p, "cashu", "cashuOperation")).map((r) => [r.kind, r.status]);
export const typeAmount = async (p: P, sats: number) => {
  for (const d of String(sats)) await tap(p, d);
};
export const signup = async (p: P) => {
  for (const n of ["Create a profile", "Continue", "Confirm profile"])
    await p.getByRole("button", { name: n }).click();
  await at(p, "wallet");
};
const searchContact = async (p: P, q: string) => {
  await visible(p, "contact-add-button").first().click();
  await at(p, "contact/new");
  const s = visible(p, "contact-search-input");
  await s.fill(q);
  await s.press("Enter");
};
export const saveContact = async (p: P, npub: string) => {
  await p.getByRole("tab", { name: "Contacts" }).click();
  await at(p, "contacts");
  await searchContact(p, npub);
  await visible(p, "contact-candidate-save").click({ timeout: 30_000 });
  await at(p, "contacts");
};
export const savedContactId = async (p: P, npub: string) => {
  const read = async () =>
    (await rows(p, "contacts", "contact"))
      .filter((r) => r.npub === npub && !Number(r.archivedAtSec ?? 0))
      .map((r) => String(r.id));
  await expect.poll(read).toHaveLength(1);
  return (await read())[0] ?? "";
};
export const addC = async (p: P, npub: string) => {
  await open(p, "contacts");
  await saveContact(p, npub);
  const id = await savedContactId(p, npub);
  await open(p, `chat/${encodeURIComponent(id)}`);
  return id;
};
export const delContact = async (p: P, cid: string) => {
  await open(p, `contact/${cid}/edit`);
  await p
    .getByRole("banner")
    .getByRole("button", { name: "Delete contact", exact: true })
    .click();
};
export const pair = async (
  boot: BootFn,
  a = "A",
  b = "B",
  o: BootOpts = {},
) => {
  const [da, db] = await Promise.all([boot(a, o), boot(b, o)]);
  await addC(da.page, db.identity.npub);
  await addC(db.page, da.identity.npub);
  return [da, db] as const;
};
export const addLnContact = async (p: P, addr: string, name?: string) => {
  await open(p, "contacts");
  await searchContact(p, addr);
  await btn(p, "Save lightning address").click({ timeout: 30_000 });
  if (name) await p.getByLabel("Name").fill(name);
  await clk(p, "contact-save");
};
export const contactRow = (
  p: P,
  c: { readonly npub: string; readonly name?: string },
) => cards(p).filter({ hasText: c.name ?? slip.formatShortNpub(c.npub) });
export const waitForContactStatusFetched = (p: P, npub: string) =>
  poll(() => ls(p, `linky_nostr_status_v2:${npub}`)).not.toBeNull();
export const chat = async (p: P, text: string) => {
  await visible(p, "chat-input").fill(text);
  await clk(p, "chat-send");
};
const MintQuote = S.Struct({ quote: S.String, request: S.String });
const QuoteState = S.Struct({ state: S.String });
export const topUp = async (p: P, sats: number, rel = false) => {
  await (rel ? go : open)(p, "wallet/topup");
  await typeAmount(p, sats);
  const qRes = p.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/v1/mint/quote/bolt11",
    { timeout: 60_000 },
  );
  await (
    rel
      ? p.locator("[data-guide='topup-show-invoice']")
      : visible(p, "topup-show-invoice")
  ).click();
  const res = await qRes;
  await (rel ? go : open)(p, "wallet");
  return rel ? S.decodeUnknownSync(MintQuote)(await res.json()).quote : "";
};
export const releaseTopUp = (p: P, sats: number) => topUp(p, sats, true);
export const importToken = async (p: P, tok: string) => {
  await open(p, "wallet/token/new");
  await shown(p.locator("textarea")).fill(tok);
  await at(p, "wallet/tokens");
};
export const emitToken = async (p: P, sat: number) => {
  await open(p, "wallet/token/emit");
  await typeAmount(p, sat);
  await tap(p, "Issue");
  await routeMatch(p, /^wallet\/token\/[0-9a-f]{16}$/);
};
export const sendTokenInChat = async (p: P, sat: number) => {
  await emitToken(p, sat);
  await tap(p, "Send to Contact", false);
  await be(() => routeOf(p), "contacts");
  await savedContactRows(p).first().click();
  await routeMatch(p, /^chat\/[0-9a-f]{16}$/);
};
export const mintQuote = async (mint: string, sats: number) =>
  S.decodeUnknownSync(MintQuote)(
    await (
      await fetch(`${mint}/v1/mint/quote/bolt11`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: sats, unit: "sat" }),
      })
    ).json(),
  );
export const quoteState = async (m: string, k: "mint" | "melt", q: string) =>
  S.decodeUnknownSync(QuoteState)(
    await (await fetch(`${m}/v1/${k}/quote/bolt11/${q}`)).json(),
  ).state;
export const releaseAddContact = async (p: P, npub: string) => {
  await go(p, "contacts");
  const cs = p.locator("[data-guide='contact-card']");
  const prev = await cs.count();
  await p.locator("[data-guide='contact-add-button']").first().click();
  await p.waitForURL(/#contact\/new$/);
  const s = p.locator("[data-guide='contact-search-input']");
  await s.fill(npub);
  await s.press("Enter");
  await btn(p, "Add").click({ timeout: 30_000 });
  await cnt(cs, prev + 1);
  await cs.first().click();
  await p.waitForURL(/#chat\/[^/]+$/);
};
export const releaseChat = async (p: P, msg: string) => {
  await p.locator('[data-guide="chat-input"]').fill(msg);
  await p.locator('[data-guide="chat-send"]').click();
  await see(p.getByTestId("chat-bubble").filter({ hasText: msg }));
};
export const test = base.extend<{ bootAccount: BootFn }>({
  bootAccount: async ({ browser }, provide, info) => {
    const list: Array<{ dev: Device; sl: boolean }> = [];
    const check = async (d: Device, sl: boolean) => {
      if (d.page.isClosed()) return;
      d.errors.assertClean();
      await expectNoBootErrorPanel(d.page, d.label);
      if (sl) await expectSingleLoad(d.page, d.label);
    };
    try {
      await provide(async (label, o = {}) => {
        const sl = o.singleLoad ?? false;
        const identity = o.identity ?? (await mkId());
        const baseURL = o.baseURL ?? info.project.use.baseURL;
        const context = await browser.newContext({
          ...(baseURL !== undefined ? { baseURL } : {}),
          serviceWorkers: o.serviceWorkers ?? "block",
          viewport: { ...MOBILE_VIEWPORT },
        });
        if (o.clockAheadMs)
          await context.clock.install({ time: Date.now() + o.clockAheadMs });
        const page = await context.newPage();
        const errors = watchAppErrors(page, label);
        const waitForInbox = watchNostrInbox(page, identity.npub);
        await prep(page, o.login ? undefined : identity, o.assets !== false);
        if (o.login) await o.login(page);
        if (o.hidden)
          await page.addInitScript(() => {
            Object.defineProperty(document, "visibilityState", {
              get: () => "hidden",
            });
            Object.defineProperty(document, "hidden", { get: () => true });
          });
        if (o.blossom) await stubBlossom(page, o.blossom);
        if (o.setup) await o.setup(page, context);
        const dev = { context, page, identity, errors, label, waitForInbox };
        if (o.goto !== false) {
          await page.goto(o.goto ?? "/#wallet");
          if (o.waitReady !== false) await waitForNetworkReady(page);
          if (o.waitInbox) await waitForInbox();
          if (o.swReady)
            await page.evaluate(
              async () => void (await navigator.serviceWorker.ready),
            );
          if (sl) await check(dev, true);
        }
        list.push({ dev, sl });
        return dev;
      });
    } finally {
      try {
        const res = await Promise.allSettled(
          list.map(({ dev, sl }) => check(dev, sl)),
        );
        expect(res.filter((r) => r.status === "rejected")).toEqual([]);
      } finally {
        for (const { dev } of list) await dev.context.close();
      }
    }
  },
});
const decodeSub = S.decodeUnknownOption(
  S.fromJsonString(
    S.Union([
      S.Tuple([
        S.Literal("REQ"),
        S.String,
        S.Struct({
          kinds: S.Array(S.Number),
          "#p": S.Array(S.String),
          limit: S.optional(S.Number),
        }),
      ]),
      S.Tuple([S.Literals(["EOSE", "CLOSE"]), S.String]),
    ]),
  ),
);
export const npubToHex = (npub: string) => {
  const d = nt.nip19.decode(npub);
  if (d.type !== "npub" || typeof d.data !== "string")
    throw new Error("Not npub");
  return d.data;
};
const nsecToKey = (nsec: string) => {
  const d = nt.nip19.decode(nsec);
  if (d.type !== "nsec") throw new Error("Not nsec");
  return d.data;
};
export const watchNostrInbox = (p: P, npub: string) => {
  const pub = npubToHex(npub);
  const ready = new Set<unknown>();
  p.on("websocket", (ws) => {
    if (!isNostrRelay(ws.url())) return;
    let sub: string | null = null;
    ws.on("framesent", ({ payload }) => {
      const f = Option.getOrUndefined(decodeSub(String(payload)));
      if (
        f?.[0] === "REQ" &&
        f[2].kinds.includes(1059) &&
        f[2]["#p"].includes(pub) &&
        f[2].limit === 1
      ) {
        sub = f[1];
        ready.delete(ws);
      } else if (f?.[0] === "CLOSE" && f[1] === sub) {
        sub = null;
        ready.delete(ws);
      }
    });
    ws.on("framereceived", ({ payload }) => {
      const f = Option.getOrUndefined(decodeSub(String(payload)));
      if (f?.[0] === "EOSE" && f[1] === sub) ready.add(ws);
    });
    ws.on("close", () => ready.delete(ws));
  });
  return () => poll(() => ready.size, 30_000).toBeGreaterThan(0);
};
const withRelay = async <T>(fn: (r: Relay) => Promise<T>) => {
  const r = await Relay.connect(NOSTR_RELAY_URL);
  try {
    return await fn(r);
  } finally {
    r.close();
  }
};
const queryBy = (npub: string, kind: number, limit: number) =>
  withRelay(
    (r) =>
      new Promise<nt.NostrEvent[]>((res, rej) => {
        const out: nt.NostrEvent[] = [];
        const t = setTimeout(() => rej(new Error("relay timeout")), 10_000);
        r.subscribe([{ authors: [npubToHex(npub)], kinds: [kind], limit }], {
          onevent: (e) => out.push(e),
          oneose: () => (clearTimeout(t), res(out)),
        });
      }),
  ).catch(() => []);
export const pubRelay = (
  nsec: string,
  tpl: Omit<nt.EventTemplate, "created_at">,
) =>
  withRelay((r) =>
    r.publish(
      nt.finalizeEvent({ ...tpl, created_at: nowSec() }, nsecToKey(nsec)),
    ),
  );
export const sendDirectMessage = (
  nsec: string,
  npub: string,
  content: string,
  created_at = nowSec(),
) => {
  const to = npubToHex(npub);
  const ev = wrapEvent(
    { content, created_at, kind: 14, tags: [["p", to]] },
    nsecToKey(nsec),
    to,
  );
  return withRelay((r) => r.publish(ev));
};
export const waitForMuteListOnRelay = (
  npub: string,
  pub: string,
  listed = true,
) =>
  be(async () => {
    const xs = await queryBy(npub, 10000, 1);
    return xs.length === 0
      ? !listed
      : xs.some((l) => l.tags.some((t) => t[0] === "p" && t[1] === pub));
  }, listed);
export const waitForProfileStatusOnRelay = (npub: string, cur: string) =>
  be(
    async () =>
      (await queryBy(npub, 30315, 10)).some(
        (e) =>
          e.tags.some((t) => t[0] === "d" && t[1] === "general") &&
          e.content.toUpperCase().includes(cur.toUpperCase()),
      ),
    true,
    30_000,
  );
const listenLocal = async (s: Server | ReturnType<typeof createTcp>) => {
  await new Promise<void>((r) => s.listen(0, "localhost", r));
  const a = s.address();
  if (!a || typeof a === "string") throw new Error("server has no port");
  return a.port;
};
const closeSrv = (
  s: Server | ReturnType<typeof createTcp>,
  socks?: Set<Socket>,
) =>
  new Promise<void>((r) => {
    socks?.forEach((x) => x.destroy());
    if ("closeAllConnections" in s) s.closeAllConnections();
    s.close(() => r());
  });
export const startSilentEvoluRelay = async () => {
  const socks = new Set<Socket>();
  let bytes = 0;
  const srv = createServer().on("upgrade", (req, sock: Socket) => {
    socks.add(sock);
    const acc = createHash("sha1")
      .update(
        `${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
      )
      .digest("base64");
    sock.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`,
    );
    sock.on("data", (c: Buffer) => (bytes += c.length));
  });
  return {
    url: `ws://localhost:${await listenLocal(srv)}`,
    hasReceivedRequest: () => bytes > 0,
    close: () => closeSrv(srv, socks),
  };
};
export const payLightningAddress = async (user: string, sats: number) => {
  const { callback } = S.decodeUnknownSync(S.Struct({ callback: S.String }))(
    await (await fetch(`${NPUBCASH_URL}/.well-known/lnurlp/${user}`)).json(),
  );
  const u = new URL(callback);
  u.searchParams.set("amount", String(sats * 1000));
  S.decodeUnknownSync(S.Struct({ pr: S.String }))(
    await (await fetch(u)).json(),
  );
};
export const fetchUserInfo = async (nsec: string) => {
  const url = `${NPUBCASH_URL}/api/v2/user/info`;
  const auth = await nt.nip98.getToken(
    url,
    "get",
    (e) => nt.finalizeEvent(e, nsecToKey(nsec)),
    true,
  );
  const U = S.Struct({
    data: S.Struct({
      user: S.Struct({ name: S.optional(S.String), mintUrl: S.String }),
    }),
  });
  return S.decodeUnknownSync(U)(
    await (await fetch(url, { headers: { Authorization: auth } })).json(),
  ).data.user;
};
export const startHandoverOrigin = async (
  releaseDist: string,
  headUrl: string,
) => {
  let build: "release" | "head" = "release";
  const notFound: string[] = [];
  const srv = createServer(async (inc, out) => {
    const pathname = new URL(inc.url ?? "/", "http://origin").pathname;
    if (build === "head") {
      try {
        const ans = await fetch(new URL(inc.url ?? "/", headUrl), {
          ...(inc.method !== undefined ? { method: inc.method } : {}),
          redirect: "manual",
        });
        if (ans.status === 404) notFound.push(`head ${pathname}`);
        out.writeHead(ans.status, Object.fromEntries(ans.headers));
        return void out.end(
          inc.method === "HEAD"
            ? undefined
            : Buffer.from(await ans.arrayBuffer()),
        );
      } catch {
        return void out.destroy();
      }
    }
    const rel = path.normalize(decodeURIComponent(pathname));
    const file = path.join(releaseDist, rel === "/" ? "index.html" : rel);
    try {
      if (!file.startsWith(releaseDist)) throw new Error("oob");
      const body = await readFile(file);
      out.writeHead(200, {
        "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
        ...(file.endsWith("index.html") ? { "cache-control": "no-store" } : {}),
      });
      out.end(inc.method === "HEAD" ? undefined : body);
    } catch {
      notFound.push(`release ${pathname}`);
      out
        .writeHead(404, { "content-type": "text/html" })
        .end("<!doctype html><title>404</title>");
    }
  });
  return {
    url: `http://localhost:${await listenLocal(srv)}`,
    serve: (next: "release" | "head") => void (build = next),
    notFound,
    close: () => closeSrv(srv),
  };
};
export const startSwitchableRelay = async (target: string) => {
  const { hostname, port } = new URL(target);
  let reachable = true;
  const open = new Set<Socket>();
  const srv = createTcp((client) => {
    if (!reachable) return void client.destroy();
    const up = connect(Number(port), hostname);
    for (const s of [client, up]) {
      open.add(s);
      s.on("close", () => open.delete(s));
      s.on("error", () => (client.destroy(), up.destroy()));
    }
    client.pipe(up).pipe(client);
  });
  return {
    url: `ws://localhost:${await listenLocal(srv)}`,
    setReachable: (next: boolean) => {
      reachable = next;
      if (!next) open.forEach((s) => s.destroy());
    },
    close: () => closeSrv(srv, open),
  };
};
export {
  bal as readBalanceSat,
  mkId as createSeedIdentity,
  open as openRoute,
  rows as shardRows,
  addC as addContactByNpub,
  typeAmount as enterAmount,
};
const sum = (ps: Cashu.Proof[]) => ps.reduce((s, p) => s + Number(p.amount), 0);
const Payload = S.Struct({
  id: S.optional(S.String),
  memo: S.optional(S.String),
  mint: S.String,
  unit: S.String,
  proofs: S.Array(
    S.Struct({ amount: S.Number, id: S.String, C: S.String, secret: S.String }),
  ),
});
export class ExternalWallet {
  readonly secretKey = nt.generateSecretKey();
  readonly pubkey = nt.getPublicKey(this.secretKey);
  readonly inbox: Array<{ content: string; wrapId: string }> = [];
  readonly errors: string[] = [];
  readonly pool = new SimplePool();
  private sub?: ReturnType<SimplePool["subscribeMany"]>;
  private proxy?: Awaited<ReturnType<typeof startSwitchableRelay>>;
  relayUrl = "";
  async start(stackRelay: string) {
    this.proxy = await startSwitchableRelay(stackRelay);
    this.relayUrl = this.proxy.url;
    await new Promise<void>((oneose) => {
      this.sub = this.pool.subscribeMany(
        [this.relayUrl],
        { kinds: [1059], "#p": [this.pubkey] },
        {
          oneose,
          onevent: (ev) => {
            try {
              assert(ev.kind === 1059 && nt.verifyEvent(ev));
              const r = unwrapEvent(ev, this.secretKey);
              if (r.kind !== 14) return;
              assert(
                r.id === nt.getEventHash(r) &&
                  r.tags.some((t) => t[0] === "p" && t[1] === this.pubkey),
              );
              this.inbox.push({ content: r.content, wrapId: ev.id });
            } catch (e) {
              this.errors.push(String(e));
            }
          },
        },
      );
    });
  }
  request(o: { amount: number; mints: string[] }) {
    const target = nt.nip19.nprofileEncode({
      pubkey: this.pubkey,
      relays: [this.relayUrl],
    });
    return new Cashu.PaymentRequest(
      [
        {
          type: Cashu.PaymentRequestTransportType.NOSTR,
          target,
          tags: [["n", "17"]],
        },
      ],
      crypto.randomUUID(),
      o.amount,
      "sat",
      o.mints,
      "External wallet interoperability",
      true,
    ).toEncodedCreqA();
  }
  decodeLinkyRequest(
    text: string,
    exp: { amount: number; pubkey: string; mints: string[]; relay: string },
  ) {
    assert(text.startsWith("creqA"));
    const req = Cashu.PaymentRequest.fromEncodedRequest(text);
    const raw = req.toRawRequest();
    assert(
      typeof raw.i === "string" &&
        raw.i.length > 0 &&
        Number(raw.a) === exp.amount &&
        raw.u === "sat" &&
        raw.s === true &&
        raw.t?.length === 1 &&
        new Set(raw.m).size === raw.m?.length,
    );
    assert.deepEqual(raw.m, exp.mints);
    const tr = req.getTransport(Cashu.PaymentRequestTransportType.NOSTR);
    assert(tr && tr.tags?.some((t) => t[0] === "n" && t.includes("17")));
    const tgt = nt.nip19.decode(tr.target);
    assert(
      tgt.type === "nprofile" &&
        tgt.data.pubkey === exp.pubkey &&
        tgt.data.relays?.includes(exp.relay),
    );
    return req;
  }
  async validateAndRedeem(text: string, encoded: string, amount: number) {
    const req = Cashu.PaymentRequest.fromEncodedRequest(encoded);
    const raw: unknown = JSON.parse(text);
    assert(
      raw &&
        typeof raw === "object" &&
        Object.keys(raw).every((k) =>
          ["id", "memo", "mint", "unit", "proofs"].includes(k),
        ),
    );
    const b = S.decodeUnknownSync(Payload)(raw);
    assert(
      b.id === req.id &&
        b.unit === req.unit &&
        (!req.mints?.length || req.mints.includes(b.mint)) &&
        b.proofs.length > 0,
    );
    const proofs: Cashu.Proof[] = b.proofs.map((p) => {
      assert(
        Number.isSafeInteger(p.amount) &&
          p.amount > 0 &&
          /^[0-9a-f]+$/i.test(p.id) &&
          /^(02|03)[0-9a-f]{64}$/i.test(p.C) &&
          p.secret.length > 0,
      );
      return {
        id: p.id,
        C: p.C,
        secret: p.secret,
        amount: Cashu.Amount.from(p.amount),
      };
    });
    const face = sum(proofs);
    assert(face >= amount);
    const w = await LH.loadMintWallet(MintUrl.make(b.mint));
    const fee = Number(w.getFeesForProofs(proofs));
    const redeemed = sum(
      await w.receive(proofs, undefined, { type: "random" }),
    );
    assert.equal(redeemed, face - fee);
    return { payload: b, face, fee, redeemed, mint: b.mint };
  }
  async sendText(pubkey: string, relays: string[], content: string) {
    assert(relays.length > 0);
    const ev = {
      kind: 14,
      created_at: nowSec(),
      tags: [["p", pubkey]],
      content,
    };
    await Promise.all(
      this.pool.publish(relays, wrapEvent(ev, this.secretKey, pubkey)),
    );
  }
  async pay(req: Cashu.PaymentRequest, id = req.id) {
    const mint = req.mints?.[0];
    assert(mint);
    const mintUrl = MintUrl.make(mint);
    const w = await LH.loadMintWallet(mintUrl);
    const amt = Number(req.amount);
    let ps = await LH.fundProofs(amt + 1, mintUrl);
    while (sum(ps) - Number(w.getFeesForProofs(ps)) < amt)
      ps = await LH.fundProofs(sum(ps) + 1, mintUrl);
    const tr = req.getTransport(Cashu.PaymentRequestTransportType.NOSTR);
    assert(tr);
    const tgt = nt.nip19.decode(tr.target);
    assert.equal(tgt.type, "nprofile");
    const proofs = ps.map((p) => ({ ...p, amount: Number(p.amount) }));
    await this.sendText(
      tgt.data.pubkey,
      tgt.data.relays ?? [],
      JSON.stringify({ id, mint, unit: "sat", proofs }),
    );
    return sum(ps) - Number(w.getFeesForProofs(ps));
  }
  async close() {
    this.sub?.close();
    this.pool.destroy();
    await this.proxy?.close();
  }
}
const Keysets = S.Struct({
  keysets: S.Array(
    S.Struct({
      id: S.String,
      unit: S.optional(S.String),
      active: S.optional(S.Boolean),
    }),
  ),
});
const RowS = S.Struct({
  at: S.Number,
  channel: S.String,
  tag: S.String,
  payload: S.Unknown,
});
const SlowW = S.Struct({
  tables: S.Array(S.String),
  rows: S.Number,
  durationMs: S.Number,
});
export type ProofFixture = Awaited<ReturnType<typeof mintProofs>>[number];
export const inspectorRowsSince = async (
  p: P,
  f: { readonly channel: string; readonly tag: string },
  sinceMs = 0,
) =>
  S.decodeUnknownSync(S.Array(RowS))(
    await p.evaluate((x) => window.__linkyE2E!.inspectorRows(x), f),
  ).filter((r) => r.at >= sinceMs);
export const readSlowWritesSince = async (p: P, sinceMs: number) =>
  (
    await inspectorRowsSince(
      p,
      { channel: "evolu.sync", tag: "WriteSlow" },
      sinceMs,
    )
  ).map((r) => ({ at: r.at, ...S.decodeUnknownSync(SlowW)(r.payload) }));
export const readStallsSince = async (p: P, sinceMs: number) => {
  const [js, db] = await Promise.all([
    inspectorRowsSince(p, { channel: "app.log", tag: "perf.jsStall" }, sinceMs),
    inspectorRowsSince(p, { channel: "evolu.sync", tag: "ReadSlow" }, sinceMs),
  ]);
  return { jsStalls: js.length, slowReads: db.length };
};
export const fetchActiveSatKeysetId = async (mint: string) => {
  const res = await fetch(`${mint}/v1/keysets`);
  if (!res.ok) throw new Error(`keysets failed: ${res.status}`);
  const { keysets } = S.decodeUnknownSync(Keysets)(await res.json());
  const ks =
    keysets.find((k) => k.active !== false && k.unit === "sat") ??
    keysets.find((k) => k.active !== false) ??
    keysets[0];
  if (!ks) throw new Error(`no keysets at ${mint}`);
  return ks.id;
};
export const mintProofs = async (
  mint: MintUrl,
  amounts: ReadonlyArray<number>,
) => {
  const w = await LH.loadMintWallet(mint);
  const out = [];
  for (let i = 0; i < amounts.length; i += 96) {
    const batch = amounts.slice(i, i + 96);
    const total = batch.reduce((s, a) => s + a, 0);
    const data = Cashu.OutputData.createRandomData(
      total,
      w.keyChain.getKeyset(),
      batch,
    );
    const ps = await w.mintProofsBolt11(
      total,
      await w.createMintQuoteBolt11(total),
      undefined,
      { type: "custom", data },
    );
    for (const p of ps)
      out.push({
        id: cashuProofIdFor(p.secret),
        mint: String(mint),
        unit: "sat",
        keysetId: p.id,
        amount: p.amount.toNumber(),
        secret: p.secret,
        c: p.C,
        dleq: p.dleq === undefined ? null : JSON.stringify(p.dleq),
      });
  }
  return out;
};
export const seedHeavyAccount = async (
  p: P,
  o: {
    readonly mintUrl: string;
    readonly keysetId?: string;
    readonly counts?: CoreE2e.AccountHistoryCounts;
    readonly scale?: number;
  },
) => {
  const history: CoreE2e.AccountHistory = {
    mint: o.mintUrl,
    keysetId: o.keysetId ?? (await fetchActiveSatKeysetId(o.mintUrl)),
    ...CoreE2e.scaleAccountHistory(
      o.counts ?? CoreE2e.DEFAULT_HEAVY_ACCOUNT,
      o.scale ?? 1,
    ),
  };
  return p.evaluate((h) => window.__linkyE2E!.seedAccountHistory(h), history);
};
