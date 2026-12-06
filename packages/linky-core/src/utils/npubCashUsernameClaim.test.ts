import {
  makeLightningInvoice,
  invoiceTimestamp,
} from "../testing/lightningInvoice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  finalizeOwnLightningAddressClaim,
  getOwnLightningAddressInputCandidate,
  getOwnLightningAddressFromUsername,
  getOwnLightningUsernameValidationIssue,
  normalizeOwnLightningUsername,
  requestOwnLightningAddressClaimPreview,
  purchaseOwnLightningAddressClaim,
  advanceOwnAddressClaim,
  fetchOwnNpubCashUsername,
  walletPaymentOf,
  type OwnLightningClaimAvailableResult,
  type WalletPayment,
} from "./npubCashUsernameClaim";
import type { PendingOwnAddressClaim } from "../state/contacts/ownAddressClaim";

describe("npubCashUsernameClaim", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(invoiceTimestamp * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("normalizes usernames and validates the hosted format", () => {
    expect(normalizeOwnLightningUsername(" Alice42 ")).toBe("alice42");
    expect(getOwnLightningAddressFromUsername("Alice42")).toBe(
      "alice42@linky.fit",
    );
    expect(getOwnLightningUsernameValidationIssue("ab")).toBe("too_short");
    expect(getOwnLightningUsernameValidationIssue("alice-42")).toBe(
      "invalid_format",
    );
    expect(getOwnLightningUsernameValidationIssue("alice42")).toBeNull();
  });

  it("treats bare names as linky.fit lightning address candidates", () => {
    expect(getOwnLightningAddressInputCandidate(" Alice42 ")).toEqual({
      issue: null,
      lightningAddress: "alice42@linky.fit",
      username: "alice42",
    });
    expect(getOwnLightningAddressInputCandidate("Alice42@Linky.Fit")).toEqual({
      issue: null,
      lightningAddress: "alice42@linky.fit",
      username: "alice42",
    });
    expect(
      getOwnLightningAddressInputCandidate("alice@example.com"),
    ).toBeNull();
  });

  it("parses payment-required username previews", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                paymentRequest: makeLightningInvoice(),
                paymentToken: "payment-token-1",
              },
              error: true,
              message: "Payment required",
            }),
            {
              headers: { "Content-Type": "application/json" },
              status: 402,
            },
          ),
      ),
    );

    const result = await requestOwnLightningAddressClaimPreview({
      makeNip98AuthHeader: async () => "nip98-token",
      serverBaseUrl: "https://npub.linky.fit",
      username: "Alice42",
    });

    expect(result.kind).toBe("available");
    if (result.kind !== "available") return;
    expect(result.username).toBe("alice42");
    expect(result.lightningAddress).toBe("alice42@linky.fit");
    expect(result.paymentToken).toBe("payment-token-1");
    expect(result.invoice.invoice).toBe(makeLightningInvoice());
  });

  it("parses username previews that are already set for the signed account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: true,
              message: "Username already set",
            }),
            {
              headers: { "Content-Type": "application/json" },
              status: 400,
            },
          ),
      ),
    );

    const result = await requestOwnLightningAddressClaimPreview({
      makeNip98AuthHeader: async () => "nip98-token",
      serverBaseUrl: "https://npub.linky.fit",
      username: "Alice42",
    });

    expect(result).toEqual({
      kind: "already_set",
      message: "Username already set",
    });
  });

  it("treats repeated finalize responses as already set", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: true,
              message: "Username already set",
            }),
            {
              headers: { "Content-Type": "application/json" },
              status: 400,
            },
          ),
      ),
    );

    const result = await finalizeOwnLightningAddressClaim({
      makeNip98AuthHeader: async () => "nip98-token",
      paymentToken: "payment-token-1",
      serverBaseUrl: "https://npub.linky.fit",
      username: "alice42",
    });

    expect(result).toEqual({ kind: "already_set" });
  });
});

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
  {
    payment = "paid",
    profile = true,
  }: { payment?: WalletPayment; profile?: boolean } = {},
) => {
  const ensureProfileNames = vi.fn(async () => profile);
  return {
    ensureProfileNames,
    step: advanceOwnAddressClaim(claim, {
      makeNip98AuthHeader: async () => "auth",
      serverBaseUrl: SERVER,
      walletPayment: async () => payment,
      ensureProfileNames,
    }),
  };
};

/** A `fetch` whose response headers arrive but whose body never ends. */
const stallBody = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener("abort", () =>
            controller.error(new Error("aborted")),
          );
        },
      });
      return new Response(body, { status: 200 });
    }),
  );

describe("walletPaymentOf", () => {
  it.each([
    [[], "unpaid"],
    [[{ status: "unpaid" }, { status: "failed" }], "unpaid"],
    [[{ status: "pending" }], "unknown"],
    [[{ status: "failed" }, { status: "paid" }], "paid"],
  ] as const)("reads melts %j as %s", (melts, payment) => {
    expect(walletPaymentOf(melts)).toBe(payment);
  });
});

describe("advanceOwnAddressClaim", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: invoiceTimestamp * 1000 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("drops a claim the wallet never paid, without asking npub.cash", async () => {
    const fetcher = serve({ claims: [reply(200)] });
    expect(await advance(claiming, { payment: "unpaid" }).step).toEqual({
      kind: "notPaid",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["paid", "unknown"] as const)(
    "claims with the stored token when the wallet says %s, then names the address in the profile",
    async (payment) => {
      const fetcher = serve({ claims: [reply(200)] });
      const { step, ensureProfileNames } = advance(claiming, { payment });
      expect(await step).toEqual({ kind: "done" });
      expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
        paymentToken: "token-1",
        username: "alice",
      });
      expect(ensureProfileNames).toHaveBeenCalledWith("alice@linky.fit");
    },
  );

  it.each([
    [
      "unpaid, as also when its mint is unreachable",
      reply(402, "Invoice unpaid..."),
    ],
    ["a server error", reply(500, "Failed to update db")],
    ["success in a body that is not npub.cash's", () => new Response("ok")],
  ])(
    "keeps a paid claim that npub.cash answers %s, however late",
    async (_, answer) => {
      vi.setSystemTime((invoiceTimestamp + 7 * 24 * 3600) * 1000);
      serve({ claims: [answer] });
      expect(await advance(claiming).step).toEqual({
        kind: "keep",
        claim: claiming,
      });
    },
  );

  it("keeps a claim whose request never answers, once the request deadline passed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            ),
          ),
      ),
    );
    const { step } = advance(claiming);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await step).toEqual({ kind: "keep", claim: claiming });
  });

  it("keeps a claim whose response body stalls, once the request deadline passed", async () => {
    stallBody();
    const { step } = advance(claiming);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await step).toEqual({ kind: "keep", claim: claiming });
  });

  it("takes an already set name as the claim when it is the claimed one", async () => {
    serve({
      claims: [reply(400, "Username already set")],
      info: ownName("alice"),
    });
    expect(await advance(claiming).step).toEqual({ kind: "done" });
  });

  it("reports a paid claim lost when the identity has another name, or someone took it", async () => {
    serve({
      claims: [reply(400, "Username already set")],
      info: ownName("bob"),
    });
    expect(await advance(claiming).step).toEqual({
      kind: "lost",
      reason: "Username already set",
    });
    serve({ claims: [reply(400, "This username is already taken")] });
    expect(await advance(claiming).step).toEqual({
      kind: "lost",
      reason: "This username is already taken",
    });
    serve({ claims: [reply(400, "Invalid payment token")] });
    expect(await advance(claiming).step).toEqual({
      kind: "lost",
      reason: "Invalid payment token",
    });
  });

  it("waits for the wallet before calling a refused claim lost", async () => {
    serve({ claims: [reply(400, "This username is already taken")] });
    expect(await advance(claiming, { payment: "unknown" }).step).toEqual({
      kind: "keep",
      claim: claiming,
    });
  });

  it("keeps the claim when the identity's name cannot be read, or comes back in another shape", async () => {
    serve({
      claims: [reply(400, "Username already set")],
      info: () => new Response("", { status: 503 }),
    });
    expect(await advance(claiming).step).toEqual({
      kind: "keep",
      claim: claiming,
    });
    serve({
      claims: [reply(400, "Username already set")],
      info: () => Response.json({ name: "bob" }),
    });
    expect(await advance(claiming).step).toEqual({
      kind: "keep",
      claim: claiming,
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

describe("fetchOwnNpubCashUsername", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const read = () =>
    fetchOwnNpubCashUsername({
      makeNip98AuthHeader: async () => "auth",
      serverBaseUrl: SERVER,
    });

  it.each([
    [{ username: "Alice", npub: "npub1x" }, "alice"],
    [{ username: null, npub: "npub1x" }, null],
    [{ npub: "npub1x" }, undefined],
    [{ username: 7 }, undefined],
  ])("reads %j as %s", async (body, name) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(body)),
    );
    expect(await read()).toBe(name);
  });

  it("gives up on a stalled body after the deadline", async () => {
    vi.useFakeTimers();
    stallBody();
    const name = read();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await name).toBeUndefined();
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
    pay = vi.fn(async () => true),
    payment = "unpaid",
    store = true,
    isStillOffered = () => true,
  }: {
    preview?: OwnLightningClaimAvailableResult;
    balance?: number;
    pay?: () => Promise<boolean>;
    payment?: WalletPayment;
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
        walletPayment: async () => payment,
      }),
    };
  };

  it.each([
    "lnbc1invalid",
    makeLightningInvoice(""),
    makeLightningInvoice("20u", 0),
  ])(
    "pays nothing for an invalid, amountless or expired invoice %s",
    async (invoice) => {
      serve({});
      const { result, pay } = buy({
        preview: offer({ invoice: { ...offer().invoice, invoice } }),
      });
      expect(await result).toEqual({ kind: "refused", reason: "invoice" });
      expect(pay).not.toHaveBeenCalled();
    },
  );

  it("pays nothing above the balance", async () => {
    serve({});
    const { result, pay } = buy({ balance: 1999 });
    expect(await result).toEqual({ kind: "refused", reason: "balance" });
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
    const pay = vi.fn(async () => true);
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

  it("refuses when the identity already has another name", async () => {
    serve({ info: ownName("bob") });
    const { result, pay } = buy();
    expect(await result).toEqual({ kind: "refused", reason: "alreadySet" });
    expect(pay).not.toHaveBeenCalled();
  });

  it("stores the claim before paying and leaves it to the driver", async () => {
    serve({});
    const remembered: Array<PendingOwnAddressClaim | null> = [];
    const pay = vi.fn(async () => {
      expect(remembered).toEqual([claiming]);
      return true;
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
      walletPayment: async () => "paid",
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

  it("drops the claim when the wallet failed and its records say nothing left", async () => {
    serve({});
    const { result, remembered } = buy({ pay: vi.fn(async () => false) });
    expect(await result).toEqual({ kind: "cancelled" });
    expect(remembered).toEqual([claiming, null]);
  });

  it.each(["paid", "unknown"] as const)(
    "keeps the claim when the wallet failed but its records say %s",
    async (payment) => {
      serve({});
      const { result, remembered } = buy({
        pay: vi.fn(async () => false),
        payment,
      });
      expect(await result).toEqual({ kind: "started" });
      expect(remembered).toEqual([claiming]);
    },
  );
});
