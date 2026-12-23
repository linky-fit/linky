import {
  makeLightningInvoice,
  invoiceTimestamp,
} from "../testing/lightningInvoice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  purchaseOwnLightningAddressClaim,
  advanceOwnAddressClaim,
  type OwnLightningClaimAvailableResult,
} from "./npubCashUsernameClaim";
import type { LightningInvoicePayment } from "../state/wallet/walletCommands";
import type { PendingOwnAddressClaim } from "../state/contacts/ownAddressClaim";

const SERVER = "https://npub.linky.fit";
const INVOICE = makeLightningInvoice();

/** npub.cash: the claim PUT answers from `claims` in turn (the last repeats), `info` names the identity's username. */
const serve = ({
  claims = [],
  info = () => Response.json({ username: null }),
}: {
  claims?: ReadonlyArray<() => Response>;
  info?: () => Response;
}) => {
  const pending = [...claims];
  const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async (url) => {
      if (url.endsWith("/api/v1/info")) return info();
      const next = pending.length > 1 ? pending.shift() : pending[0];
      if (!next) throw new Error("no claim answer");
      return next();
    },
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
const reply = (status: number, message?: string) => () =>
  Response.json(
    message === undefined ? { error: false } : { error: true, message },
    { status },
  );
const ownName = (username: string | null) => () =>
  Response.json({ username, npub: "npub1x", mintUrl: "m" });

const claiming: PendingOwnAddressClaim = {
  phase: "claiming",
  username: "alice",
  lightningAddress: "alice@linky.fit",
  paymentToken: "token-1",
  invoice: INVOICE,
};
const named: PendingOwnAddressClaim = {
  phase: "named",
  username: "alice",
  lightningAddress: "alice@linky.fit",
};

const advance = (
  claim: PendingOwnAddressClaim,
  { paid = true, profile = true }: { paid?: boolean; profile?: boolean } = {},
) => {
  const ensureProfileNames = vi.fn(async () => profile);
  return {
    ensureProfileNames,
    step: advanceOwnAddressClaim(claim, {
      makeNip98AuthHeader: async () => "auth",
      serverBaseUrl: SERVER,
      walletPaid: async () => paid,
      ensureProfileNames,
    }),
  };
};

describe("advanceOwnAddressClaim", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: invoiceTimestamp * 1000 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("claims with the stored token even when the wallet does not show it paid, then names the address in the profile", async () => {
    const fetcher = serve({ claims: [reply(200)] });
    const { step, ensureProfileNames } = advance(claiming, { paid: false });
    expect(await step).toEqual({ kind: "done" });
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
      paymentToken: "token-1",
      username: "alice",
    });
    expect(ensureProfileNames).toHaveBeenCalledWith("alice@linky.fit");
  });

  it("keeps a claim npub.cash answers unpaid, however late", async () => {
    vi.setSystemTime((invoiceTimestamp + 7 * 24 * 3600) * 1000);
    serve({ claims: [reply(402, "Invoice unpaid...")] });
    expect(await advance(claiming).step).toEqual({
      kind: "keep",
      claim: claiming,
    });
  });

  it("takes an already set name as the claim when it is the claimed one", async () => {
    serve({
      claims: [reply(400, "Username already set")],
      info: ownName("alice"),
    });
    expect(await advance(claiming).step).toEqual({ kind: "done" });
  });

  it("reports a claim the wallet shows paid lost when someone took it", async () => {
    serve({
      claims: [reply(400, "This username is already taken")],
      info: ownName(null),
    });
    expect(await advance(claiming).step).toEqual({
      kind: "lost",
      reason: "This username is already taken",
    });
  });

  it("keeps a refused claim not known to be paid, with the refusal, and asks again later", async () => {
    serve({ claims: [reply(400, "This username is already taken")] });
    const refused = { ...claiming, refusal: "This username is already taken" };
    expect(await advance(claiming, { paid: false }).step).toEqual({
      kind: "keep",
      claim: refused,
    });
    expect(await advance(refused).step).toEqual({
      kind: "lost",
      reason: "This username is already taken",
    });
  });

  it("moves to named when the profile could not be read or saved, and then only finishes the profile", async () => {
    const fetcher = serve({ claims: [reply(200)] });
    expect(await advance(claiming, { profile: false }).step).toEqual({
      kind: "keep",
      claim: named,
    });
    fetcher.mockClear();
    expect(await advance(named).step).toEqual({ kind: "done" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("purchaseOwnLightningAddressClaim", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: invoiceTimestamp * 1000 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const offer = (
    fields: Partial<OwnLightningClaimAvailableResult> = {},
  ): OwnLightningClaimAvailableResult => ({
    kind: "available",
    username: "alice",
    lightningAddress: "alice@linky.fit",
    paymentToken: "token-1",
    invoice: {
      invoice: INVOICE,
      amountSat: 2000,
      expiresAtSec: invoiceTimestamp + 3600,
      description: "Username purchase",
    },
    ...fields,
  });

  const buy = ({
    preview = offer(),
    balance = 5000,
    pay = vi.fn(async (): Promise<LightningInvoicePayment> => "paid"),
    store = true,
    isStillOffered = () => true,
  }: {
    preview?: OwnLightningClaimAvailableResult;
    balance?: number;
    pay?: () => Promise<LightningInvoicePayment>;
    store?: boolean;
    isStillOffered?: () => boolean;
  } = {}) => {
    const remembered: Array<PendingOwnAddressClaim | null> = [];
    return {
      remembered,
      pay,
      result: purchaseOwnLightningAddressClaim({
        availableBalanceSat: balance,
        isStillOffered,
        makeNip98AuthHeader: async () => "auth",
        payLightningInvoiceWithCashu: pay,
        preview,
        rememberClaim: (claim) => {
          remembered.push(claim);
          return store;
        },
        serverBaseUrl: SERVER,
      }),
    };
  };

  it("pays nothing for an expired invoice", async () => {
    serve({});
    const { result, pay } = buy({
      preview: offer({
        invoice: {
          ...offer().invoice,
          invoice: makeLightningInvoice("20u", 0),
        },
      }),
    });
    expect(await result).toEqual({ kind: "refused", reason: "invoice" });
    expect(pay).not.toHaveBeenCalled();
  });

  it("asks npub.cash for the identity's name first, and pays nothing when that fails", async () => {
    serve({ info: () => new Response("", { status: 502 }) });
    const { result, pay, remembered } = buy();
    expect(await result).toEqual({ kind: "refused", reason: "checkFailed" });
    expect(pay).not.toHaveBeenCalled();
    expect(remembered).toEqual([]);
  });

  it("pays nothing when the offer changed while npub.cash was asked", async () => {
    serve({});
    let offered = true;
    const pay = vi.fn(async (): Promise<LightningInvoicePayment> => "paid");
    const { result, remembered } = buy({ pay, isStillOffered: () => offered });
    offered = false;
    expect(await result).toEqual({ kind: "cancelled" });
    expect(pay).not.toHaveBeenCalled();
    expect(remembered).toEqual([]);
  });

  it("pays nothing when another tab or device already bought this name, and only finishes the profile", async () => {
    serve({ info: ownName("alice") });
    const { result, pay, remembered } = buy();
    expect(await result).toEqual({ kind: "started" });
    expect(pay).not.toHaveBeenCalled();
    expect(remembered).toEqual([named]);
  });

  it("stores the claim before paying and leaves it to the driver", async () => {
    serve({});
    const remembered: Array<PendingOwnAddressClaim | null> = [];
    const pay = vi.fn(async (): Promise<LightningInvoicePayment> => {
      expect(remembered).toEqual([claiming]);
      return "paid";
    });
    const run = purchaseOwnLightningAddressClaim({
      availableBalanceSat: 5000,
      isStillOffered: () => true,
      makeNip98AuthHeader: async () => "auth",
      payLightningInvoiceWithCashu: pay,
      preview: offer(),
      rememberClaim: (claim) => {
        remembered.push(claim);
        return true;
      },
      serverBaseUrl: SERVER,
    });
    expect(await run).toEqual({ kind: "started" });
    expect(remembered).toEqual([claiming]);
  });

  it("pays nothing when the device refuses to store the claim", async () => {
    serve({});
    const { result, pay } = buy({ store: false });
    expect(await result).toEqual({ kind: "refused", reason: "storage" });
    expect(pay).not.toHaveBeenCalled();
  });

  it("pays nothing when the device refuses to store a name bought earlier", async () => {
    serve({ info: ownName("alice") });
    const { result, pay } = buy({ store: false });
    expect(await result).toEqual({ kind: "refused", reason: "storage" });
    expect(pay).not.toHaveBeenCalled();
  });

  it("keeps the claim when the payment may have reached the mint, even when it threw", async () => {
    serve({});
    const unknown = buy({
      pay: vi.fn(async (): Promise<LightningInvoicePayment> => "unknown"),
    });
    expect(await unknown.result).toEqual({ kind: "started" });
    expect(unknown.remembered).toEqual([claiming]);
    const threw = buy({
      pay: vi.fn(async (): Promise<LightningInvoicePayment> => {
        throw new Error("melt response malformed");
      }),
    });
    expect(await threw.result).toEqual({ kind: "started" });
    expect(threw.remembered).toEqual([claiming]);
  });
});
