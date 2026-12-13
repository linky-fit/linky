import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingOwnAddressClaim } from "../state/contacts";
import type { LightningInvoicePayment } from "../state/wallet";
import { invoiceTimestamp as T0, makeLightningInvoice } from "../testing/index";
import * as U from "../utils";
const SRV = "https://npub.linky.fit";
const INV = makeLightningInvoice();
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const serve = ({
  claims = [],
  info = () => Response.json({ username: null }),
}: {
  claims?: ReadonlyArray<() => Response>;
  info?: () => Response;
} = {}) => {
  const q = [...claims];
  const fn = vi.fn<(u: string, i?: RequestInit) => Promise<Response>>(
    async (url) => {
      if (url.endsWith("/api/v1/info")) return info();
      const next = q.length > 1 ? q.shift() : q[0];
      if (!next) throw new Error("no claim answer");
      return next();
    },
  );
  vi.stubGlobal("fetch", fn);
  return fn;
};
const reply = (status: number, message?: string) => () =>
  Response.json(
    message === undefined ? { error: false } : { error: true, message },
    { status },
  );
const ownName = (username: string | null) => () =>
  Response.json({ username, npub: "npub1x", mintUrl: "m" });
const base = { username: "alice", lightningAddress: "alice@linky.fit" };
const claiming: PendingOwnAddressClaim = {
  ...base,
  phase: "claiming",
  paymentToken: "token-1",
  invoice: INV,
};
const named: PendingOwnAddressClaim = { ...base, phase: "named" };
const adv = (c: PendingOwnAddressClaim, paid = true, profile = true) => {
  const ensureProfileNames = vi.fn(async () => profile);
  const step = U.advanceOwnAddressClaim(c, {
    makeNip98AuthHeader: async () => "auth",
    serverBaseUrl: SRV,
    walletPaid: async () => paid,
    ensureProfileNames,
  });
  return { ensureProfileNames, step };
};
const setupClock = () => {
  beforeEach(() => vi.useFakeTimers({ now: T0 * 1000 }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
};
describe("advanceOwnAddressClaim", () => {
  setupClock();
  it("claims with stored token even if wallet does not show it paid, then updates profile", async () => {
    const f = serve({ claims: [reply(200)] });
    const { step, ensureProfileNames } = adv(claiming, false);
    eq(await step, { kind: "done" });
    const body = JSON.parse(String(f.mock.calls[0]?.[1]?.body));
    eq(body, { paymentToken: "token-1", username: "alice" });
    expect(ensureProfileNames).toHaveBeenCalledWith("alice@linky.fit");
  });
  it("keeps a claim npub.cash answers unpaid, however late", async () => {
    vi.setSystemTime((T0 + 7 * 24 * 3600) * 1000);
    serve({ claims: [reply(402, "Invoice unpaid...")] });
    eq(await adv(claiming).step, { kind: "keep", claim: claiming });
  });
  it("takes an already set name as done when it matches the claimed one", async () => {
    serve({
      claims: [reply(400, "Username already set")],
      info: ownName("alice"),
    });
    eq(await adv(claiming).step, { kind: "done" });
  });
  it("reports a paid claim lost when someone took it", async () => {
    const msg = "This username is already taken";
    serve({ claims: [reply(400, msg)], info: ownName(null) });
    eq(await adv(claiming).step, { kind: "lost", reason: msg });
  });
  it("keeps a refused claim not known to be paid, then reports lost once paid", async () => {
    const msg = "This username is already taken";
    serve({ claims: [reply(400, msg)] });
    const refused = { ...claiming, refusal: msg };
    eq(await adv(claiming, false).step, { kind: "keep", claim: refused });
    eq(await adv(refused).step, { kind: "lost", reason: msg });
  });
  it("moves to named when profile save fails, then only finishes the profile", async () => {
    const f = serve({ claims: [reply(200)] });
    eq(await adv(claiming, true, false).step, { kind: "keep", claim: named });
    f.mockClear();
    eq(await adv(named).step, { kind: "done" });
    expect(f).not.toHaveBeenCalled();
  });
});
describe("purchaseOwnLightningAddressClaim", () => {
  setupClock();
  const offer = (invoice = INV): U.OwnLightningClaimAvailableResult => ({
    ...base,
    kind: "available",
    paymentToken: "token-1",
    invoice: {
      invoice,
      amountSat: 2000,
      expiresAtSec: T0 + 3600,
      description: "Username purchase",
    },
  });
  const buy = ({
    preview = offer(),
    pay = vi.fn(async (): Promise<LightningInvoicePayment> => "paid"),
    store = true,
    isStillOffered = () => true,
  }: {
    preview?: U.OwnLightningClaimAvailableResult;
    pay?: () => Promise<LightningInvoicePayment>;
    store?: boolean;
    isStillOffered?: () => boolean;
  } = {}) => {
    const remembered: Array<PendingOwnAddressClaim | null> = [];
    const result = U.purchaseOwnLightningAddressClaim({
      availableBalanceSat: 5000,
      isStillOffered,
      makeNip98AuthHeader: async () => "auth",
      payLightningInvoiceWithCashu: pay,
      preview,
      rememberClaim: (c) => (remembered.push(c), store),
      serverBaseUrl: SRV,
    });
    return { remembered, pay, result };
  };
  it("pays nothing for an expired invoice", async () => {
    serve();
    const { result, pay } = buy({
      preview: offer(makeLightningInvoice("20u", 0)),
    });
    eq(await result, { kind: "refused", reason: "invoice" });
    expect(pay).not.toHaveBeenCalled();
  });
  it("asks npub.cash for the identity's name first and pays nothing on failure", async () => {
    serve({ info: () => new Response("", { status: 502 }) });
    const { result, pay, remembered } = buy();
    eq(await result, { kind: "refused", reason: "checkFailed" });
    expect(pay).not.toHaveBeenCalled();
    eq(remembered, []);
  });
  it("pays nothing when the offer changed while npub.cash was asked", async () => {
    serve();
    let offered = true;
    const { result, pay, remembered } = buy({ isStillOffered: () => offered });
    offered = false;
    eq(await result, { kind: "cancelled" });
    expect(pay).not.toHaveBeenCalled();
    eq(remembered, []);
  });
  it("pays nothing when another device already bought this name", async () => {
    serve({ info: ownName("alice") });
    const { result, pay, remembered } = buy();
    eq(await result, { kind: "started" });
    expect(pay).not.toHaveBeenCalled();
    eq(remembered, [named]);
  });
  it("stores the claim before paying and refuses if storage rejects", async () => {
    serve();
    const b1 = buy({
      pay: async () => {
        eq(b1.remembered, [claiming]);
        return "paid";
      },
    });
    eq(await b1.result, { kind: "started" });
    eq(b1.remembered, [claiming]);
    const b2 = buy({ store: false });
    eq(await b2.result, { kind: "refused", reason: "storage" });
    expect(b2.pay).not.toHaveBeenCalled();
  });
  it("keeps the claim when payment outcome is unknown or throws", async () => {
    serve();
    const u = buy({ pay: async () => "unknown" });
    eq(await u.result, { kind: "started" });
    eq(u.remembered, [claiming]);
    const t = buy({
      pay: async () => {
        throw new Error("melt response malformed");
      },
    });
    eq(await t.result, { kind: "started" });
    eq(t.remembered, [claiming]);
  });
});
