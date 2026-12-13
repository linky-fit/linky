import { bech32 } from "@scure/base";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as L from "./lightning";

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const toWords = (n: number, min = 0) => {
  const out: number[] = [];
  for (let r = n; r > 0 || out.length === 0; r = Math.floor(r / 32))
    out.unshift(r % 32);
  while (out.length < min) out.unshift(0);
  return out;
};
const tag = (ch: string, data: number[]) => [
  CHARSET.indexOf(ch),
  ...toWords(data.length, 2),
  ...data,
];
const validInvoice =
  "lnbc20u1pvjluezhp58yjmdan79s6qqdhdzgynm4zwqd5d7xmw5fk98klysy043l2ahrqspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqfppqw508d6qejxtdg4y5r3zarvary0c5xw7kxqrrsssp5m6kmam774klwlh4dhmhaatd7al02m0h0m6kmam774klwlh4dhmhs9qypqqqcqpf3cwux5979a8j28d4ydwahx00saa68wq3az7v9jdgzkghtxnkf3z5t7q5suyq2dl9tqwsap8j0wptc82cpyvey9gf6zyylzrm60qtcqsq7egtsq";
const decoded = bech32.decodeUnsafe(validInvoice, 5000);
assert(decoded !== undefined);
const withAmount = (a: string) =>
  bech32.encode(`lnbc${a}`, decoded.words, 5000);
const enc = (u: string) =>
  bech32.encode("lnurl", bech32.toWords(new TextEncoder().encode(u)), 2048);
const k1 = "a".repeat(64);
const AUTH_URL = `https://example.com/lnurl-auth?tag=login&k1=${k1}&action=login`;
const sig = { publicKeyHex: "02".padEnd(66, "b"), signatureHex: "3045ff" };
const payReq = (callback: string) => ({
  tag: "payRequest",
  callback,
  minSendable: 1000,
  maxSendable: 1000,
  metadata: '[["text/plain","payment"]]',
});
const wReq = (callback: string) => ({
  tag: "withdrawRequest",
  callback,
  k1,
  minWithdrawable: 1000,
  maxWithdrawable: 1000,
});
afterEach(() => vi.restoreAllMocks());

describe("invoice & LNURL", () => {
  it("reads previews, validates payable invoices, and builds fallback ladders", () => {
    const inv = bech32.encode(
      "lnbc25u",
      [
        ...toWords(1_700_000_000, 7),
        ...tag("d", bech32.toWords(new TextEncoder().encode("Coffee beans"))),
        ...tag("x", toWords(7200)),
        ...new Array<number>(104).fill(0),
      ],
      5_000,
    );
    expect(L.getLightningInvoicePreview(inv)).toEqual({
      amountSat: 2500,
      description: "Coffee beans",
      expiresAtSec: 1_700_007_200,
      invoice: inv,
    });
    expect(L.parseBolt11AmountMsat("lnbc9999999999999999p1test")).toBeNull();
    expect(L.parseBolt11AmountMsat("lnbc20000000000000010p1test")).toBe(
      2_000_000_000_000_001,
    );
    expect(L.parseBolt11AmountMsat("lnbcrt10n1test")).toBe(1000);
    expect(L.getPayableLightningInvoice(validInvoice)).toMatchObject({
      amountSat: 2000,
      expiresAtSec: 1496318258,
    });
    expect(L.getPayableLightningInvoice(withAmount("10p"))?.amountSat).toBe(1);
    expect(L.getPayableLightningInvoice(withAmount("10010p"))?.amountSat).toBe(
      2,
    );
    for (const bad of [
      "lnbc20u1invalid",
      withAmount(""),
      withAmount("0"),
      withAmount("1p"),
      "lnbc" + "q".repeat(5000),
      validInvoice.slice(0, -1) + "p",
    ])
      expect(L.getPayableLightningInvoice(bad)).toBeNull();
    expect(L.buildPaymentAmountAttempts(10, 10)).toEqual([10, 9, 8, 7, 5, 2]);
    expect(
      L.getPaymentAmountShortage("Insufficient funds (need 101, have 100)"),
    ).toBe(1);
    expect(
      L.buildPaymentFailureAmountAttempts(
        150,
        "MintOperationError: not enough inputs provided for melt. Provided: 150, needed: 151",
      ),
    ).toEqual([149, 148, 147, 145, 142, 137, 129]);
    expect(L.isRetryablePaymentAmountFailure("Invoice missing")).toBe(false);
  });

  it("enforces HTTPS on targets, callbacks, redirects, and auth previews", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected fetch"));
    const fb = vi.fn();
    for (const target of [
      "http://example.com/pay",
      "http://localhost/pay",
      "ftp://example.com/pay",
      enc("http://example.com/pay"),
    ]) {
      expect([
        L.isLnurlPayTarget(target),
        L.isLnurlWithdrawTarget(target),
      ]).toEqual([false, false]);
      await expect(L.fetchLnurlPayPreview(target, fb)).rejects.toThrow();
      await expect(L.fetchLnurlWithdrawPreview(target, fb)).rejects.toThrow();
    }
    expect(spy).not.toHaveBeenCalled();
    const badAuth = `http://example.com/auth?tag=login&k1=${k1}`;
    expect([
      L.parseLnurlAuthTarget(badAuth),
      L.parseLnurlAuthTarget(enc(badAuth)),
    ]).toEqual([null, null]);
    const sign = vi.fn(() => sig);
    await expect(
      L.submitLnurlAuth(
        {
          preview: {
            action: "login",
            domain: "example.com",
            k1,
            requestUrl: badAuth,
          },
          sign,
        },
        fb,
      ),
    ).rejects.toThrow("HTTPS");
    expect(sign).not.toHaveBeenCalled();
    for (const cb of ["http://example.com/callback", "javascript:alert(1)"]) {
      spy.mockResolvedValueOnce(Response.json(payReq(cb)));
      await expect(
        L.fetchLnurlInvoiceForTarget("alice@example.com", 1, undefined, fb),
      ).rejects.toThrow("HTTPS");
      spy.mockResolvedValueOnce(Response.json(wReq(cb)));
      await expect(
        L.fetchLnurlWithdrawPreview("https://example.com/withdraw", fb),
      ).rejects.toThrow("HTTPS");
      await expect(
        L.redeemLnurlWithdraw(
          { callback: cb, invoice: "lnbc10n1test", k1 },
          fb,
        ),
      ).rejects.toThrow("HTTPS");
    }
    spy.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "http://127.0.0.1/callback" },
      }),
    );
    await expect(
      L.fetchLnurlPayPreview("https://example.com/pay", fb),
    ).rejects.toThrow("HTTPS");
    expect(fb).not.toHaveBeenCalled();
  });

  it("verifies LUD-06 amounts, ignores foreign previews, and submits LNURL-auth", async () => {
    const cb = "https://example.com/callback";
    for (const [pr, msg] of [
      ["lnbc1testinvoice", "LNURL invoice missing amount"],
      ["lnbc20n1testinvoice", "LNURL invoice amount mismatch"],
    ] as const) {
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json(payReq(cb)))
        .mockResolvedValueOnce(Response.json({ pr }));
      await expect(
        L.fetchLnurlInvoiceForTarget("alice@example.com", 1),
      ).rejects.toThrow(msg);
      vi.restoreAllMocks();
    }
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json(payReq(cb)),
    );
    const bob = await L.fetchLnurlPayPreview("bob@example.com");
    vi.restoreAllMocks();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(payReq(cb)))
      .mockResolvedValueOnce(Response.json({ pr: "lnbc10n1testinvoice" }));
    await L.fetchLnurlInvoiceForTarget(
      "alice@example.com",
      1,
      undefined,
      undefined,
      bob,
    );
    expect(spy.mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual([
      "/.well-known/lnurlp/alice",
      "/callback",
    ]);
    spy.mockClear();
    expect(L.parseLnurlAuthTarget(enc(AUTH_URL).toUpperCase())).toEqual({
      action: "login",
      domain: "example.com",
      k1,
      requestUrl: AUTH_URL,
    });
    expect(spy).not.toHaveBeenCalled();
    for (const bad of [
      enc("https://example.com/lnurlp/alice"),
      `https://example.com/a?tag=withdrawRequest&k1=${k1}`,
      "https://example.com/a?tag=login&k1=nothex",
      "https://example.com/a?tag=login",
      "alice@example.com",
    ])
      expect(L.isLnurlAuthTarget(bad)).toBe(false);
    const preview = L.parseLnurlAuthTarget(AUTH_URL);
    assert(preview !== null);
    spy.mockResolvedValueOnce(Response.json({ status: "OK" }));
    const sign = vi.fn().mockReturnValue(sig);
    await L.submitLnurlAuth({ preview, sign });
    expect(sign).toHaveBeenCalledWith({
      challengeHex: k1,
      domain: "example.com",
    });
    const called = new URL(String(spy.mock.calls[0]?.[0]));
    expect([
      called.searchParams.get("key"),
      called.searchParams.get("sig"),
    ]).toEqual([sig.publicKeyHex, sig.signatureHex]);
    spy.mockClear();
    const fb = vi.fn(async () =>
      Response.json({ error: "Proxy failed" }, { status: 502 }),
    );
    await expect(
      L.submitLnurlAuth({ preview, sign: () => sig }, fb),
    ).rejects.toThrow("HTTP 502");
    expect(spy).not.toHaveBeenCalled();
  });
});
