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
  completeOwnLightningAddressClaim,
  type OwnLightningClaimAvailableResult,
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

describe("purchaseOwnLightningAddressClaim", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(invoiceTimestamp * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const preview = (): OwnLightningClaimAvailableResult => ({
    kind: "available",
    username: "alice",
    lightningAddress: "alice@linky.fit",
    paymentToken: "original-token",
    invoice: {
      invoice: makeLightningInvoice(),
      amountSat: 2000,
      expiresAtSec: invoiceTimestamp + 3600,
      description: "Username purchase",
    },
  });

  it.each(["lnbc1invalid", makeLightningInvoice("")])(
    "rejects invalid invoice %s even if a caller supplies a numeric preview",
    async (invoice) => {
      const pay = vi.fn(async () => true);
      const result = await purchaseOwnLightningAddressClaim({
        availableBalanceSat: 5000,
        preview: { ...preview(), invoice: { ...preview().invoice, invoice } },
        makeNip98AuthHeader: async () => "auth",
        payLightningInvoiceWithCashu: pay,
        rememberClaim: () => true,
        saveClaimedLightningAddress: async () => true,
        serverBaseUrl: "https://npub.linky.fit",
      });
      expect(result.kind).toBe("error");
      expect(pay).not.toHaveBeenCalled();
    },
  );

  it("rejects insufficient balance even if the UI guard is bypassed", async () => {
    const pay = vi.fn(async () => true);
    expect(
      await purchaseOwnLightningAddressClaim({
        availableBalanceSat: 1999,
        preview: preview(),
        makeNip98AuthHeader: async () => "auth",
        payLightningInvoiceWithCashu: pay,
        rememberClaim: () => true,
        saveClaimedLightningAddress: async () => true,
        serverBaseUrl: "https://npub.linky.fit",
      }),
    ).toEqual({ kind: "error", message: "Insufficient balance" });
    expect(pay).not.toHaveBeenCalled();
  });

  it("freezes the approved claim across asynchronous payment", async () => {
    const approved = preview();
    const originalInvoice = approved.invoice.invoice;
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ error: false })),
    );
    vi.stubGlobal("fetch", fetcher);
    const save = vi.fn(async () => true);
    const pay = vi.fn(async () => {
      approved.paymentToken = "substituted-token";
      approved.username = "mallory";
      approved.lightningAddress = "mallory@linky.fit";
      approved.invoice.invoice = makeLightningInvoice("40u");
      return true;
    });
    expect(
      await purchaseOwnLightningAddressClaim({
        availableBalanceSat: 5000,
        preview: approved,
        makeNip98AuthHeader: async () => "auth",
        payLightningInvoiceWithCashu: pay,
        rememberClaim: () => true,
        saveClaimedLightningAddress: save,
        serverBaseUrl: "https://npub.linky.fit",
      }),
    ).toEqual({ kind: "claimed" });
    expect(pay).toHaveBeenCalledWith(originalInvoice);
    expect(fetcher).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({
          paymentToken: "original-token",
          username: "alice",
        }),
      }),
    );
    expect(save).toHaveBeenCalledWith("alice@linky.fit");
  });
});

describe("a paid own address claim", () => {
  const SERVER = "https://npub.linky.fit";
  const claim = (fields: Partial<PendingOwnAddressClaim> = {}) => ({
    username: "alice",
    lightningAddress: "alice@linky.fit",
    paymentToken: "token-1",
    invoiceExpiresAtSec: invoiceTimestamp + 3600,
    claimed: false,
    ...fields,
  });
  /** npub.cash answering the claim PUTs in turn, and `info` for the identity's name. */
  const serve = (
    claims: ReadonlyArray<() => Response>,
    info: () => Response = () => new Response("{}", { status: 500 }),
  ) => {
    const answers = [...claims];
    const fetcher = vi.fn(async (url: string) =>
      url.endsWith("/api/v1/info")
        ? info()
        : (answers.shift() ?? answers.at(-1) ?? claims.at(-1))!(),
    );
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  };
  const reply = (status: number, message?: string) => () =>
    new Response(
      JSON.stringify(
        message === undefined ? { error: false } : { error: true, message },
      ),
      { status },
    );
  const complete = (
    pending: PendingOwnAddressClaim,
    save = vi.fn(async () => true),
  ) =>
    completeOwnLightningAddressClaim({
      claim: pending,
      makeNip98AuthHeader: async () => "auth",
      saveClaimedLightningAddress: save,
      serverBaseUrl: SERVER,
    });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(invoiceTimestamp * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("stays pending while npub.cash reports the invoice unpaid five times, as for a melt still settling", async () => {
    const fetcher = serve([reply(402, "Invoice unpaid...")]);
    const result = complete(claim());
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ kind: "pending", claim: claim() });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("claims and saves at a later pass once the invoice settled", async () => {
    serve([reply(200)]);
    const save = vi.fn(async () => true);
    expect(await complete(claim(), save)).toEqual({ kind: "claimed" });
    expect(save).toHaveBeenCalledWith("alice@linky.fit");
  });

  it("keeps a claimed name pending when the profile save fails, and then only saves", async () => {
    const fetcher = serve([reply(200)]);
    expect(
      await complete(
        claim(),
        vi.fn(async () => false),
      ),
    ).toEqual({
      kind: "pending",
      claim: claim({ claimed: true }),
    });
    fetcher.mockClear();
    expect(await complete(claim({ claimed: true }))).toEqual({
      kind: "claimed",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("takes an already set name as the claim when it is the claimed one", async () => {
    serve([reply(400, "Username already set")], () =>
      Response.json({ username: "alice", npub: "npub1x", mintUrl: "m" }),
    );
    expect(await complete(claim())).toEqual({ kind: "claimed" });
  });

  it("fails for good, paid, when the identity already has another name", async () => {
    serve([reply(400, "Username already set")], () =>
      Response.json({ username: "bob", npub: "npub1x", mintUrl: "m" }),
    );
    expect(await complete(claim())).toEqual({
      kind: "failed",
      paid: true,
      message: "Username already set",
    });
  });

  it("stays pending when it cannot learn the identity's name", async () => {
    serve([reply(400, "Username already set")]);
    expect(await complete(claim())).toEqual({
      kind: "pending",
      claim: claim(),
    });
  });

  it("fails for good, paid, when someone else took the name meanwhile", async () => {
    serve([reply(400, "This username is already taken")]);
    expect(await complete(claim())).toEqual({
      kind: "failed",
      paid: true,
      message: "This username is already taken",
    });
  });

  it("stays pending on a server or network error", async () => {
    serve([reply(500, "Failed to update db")]);
    expect((await complete(claim())).kind).toBe("pending");
  });

  it("gives up unpaid a day after the invoice expired, when nothing can pay it any more", async () => {
    vi.setSystemTime((invoiceTimestamp + 3600 + 24 * 3600 + 1) * 1000);
    serve([reply(402, "Invoice unpaid...")]);
    const result = complete(claim());
    await vi.runAllTimersAsync();
    expect(await result).toEqual({
      kind: "failed",
      paid: false,
      message: "Invoice unpaid...",
    });
  });
});

describe("purchaseOwnLightningAddressClaim and the stored claim", () => {
  const offer = (): OwnLightningClaimAvailableResult => ({
    kind: "available",
    username: "alice",
    lightningAddress: "alice@linky.fit",
    paymentToken: "token-1",
    invoice: {
      invoice: makeLightningInvoice(),
      amountSat: 2000,
      expiresAtSec: invoiceTimestamp + 3600,
      description: "Username purchase",
    },
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(invoiceTimestamp * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const buy = (
    remembered: Array<PendingOwnAddressClaim | null>,
    { pay = vi.fn(async () => true), store = true } = {},
  ) =>
    purchaseOwnLightningAddressClaim({
      availableBalanceSat: 5000,
      preview: offer(),
      makeNip98AuthHeader: async () => "auth",
      payLightningInvoiceWithCashu: pay,
      rememberClaim: (claim) => {
        remembered.push(claim);
        return store;
      },
      saveClaimedLightningAddress: async () => true,
      serverBaseUrl: "https://npub.linky.fit",
    });

  it("stores the claim before paying, and forgets it once the profile names the address", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: false })),
    );
    const remembered: Array<PendingOwnAddressClaim | null> = [];
    const pay = vi.fn(async () => {
      expect(remembered).toHaveLength(1);
      return true;
    });
    expect(await buy(remembered, { pay })).toEqual({ kind: "claimed" });
    expect(remembered).toEqual([
      {
        username: "alice",
        lightningAddress: "alice@linky.fit",
        paymentToken: "token-1",
        invoiceExpiresAtSec: invoiceTimestamp + 3600,
        claimed: false,
      },
      null,
    ]);
  });

  it("pays nothing when the device refuses to store the claim", async () => {
    const pay = vi.fn(async () => true);
    expect((await buy([], { pay, store: false })).kind).toBe("error");
    expect(pay).not.toHaveBeenCalled();
  });

  it("forgets the claim when the wallet paid nothing", async () => {
    const remembered: Array<PendingOwnAddressClaim | null> = [];
    expect(await buy(remembered, { pay: vi.fn(async () => false) })).toEqual({
      kind: "cancelled",
    });
    expect(remembered.at(-1)).toBeNull();
  });

  it("keeps the claim for the next start when npub.cash has not confirmed the payment", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: true, message: "Invoice unpaid..." },
          { status: 402 },
        ),
      ),
    );
    const remembered: Array<PendingOwnAddressClaim | null> = [];
    const result = buy(remembered);
    await vi.runAllTimersAsync();
    expect((await result).kind).toBe("pending");
    expect(remembered.at(-1)).toMatchObject({ username: "alice" });
  });
});
