import { bech32 } from "@scure/base";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as L from "./index";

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

describe("LNURL HTTPS policy, pay/withdraw verification, and auth", () => {
  it.each([
    "http://example.com/pay",
    "http://localhost/pay",
    "ftp://example.com/pay",
    enc("http://example.com/pay"),
  ])("rejects insecure target before transport: %s", async (target) => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected fetch"));
    const fb = vi.fn();
    expect(L.isLnurlPayTarget(target)).toBe(false);
    expect(L.isLnurlWithdrawTarget(target)).toBe(false);
    await expect(L.fetchLnurlPayPreview(target, fb)).rejects.toThrow();
    await expect(L.fetchLnurlWithdrawPreview(target, fb)).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
    expect(fb).not.toHaveBeenCalled();
  });
  it("rejects insecure callbacks, redirects, and auth previews", async () => {
    const badAuth = `http://example.com/auth?tag=login&k1=${k1}`;
    expect(L.parseLnurlAuthTarget(badAuth)).toBeNull();
    expect(L.parseLnurlAuthTarget(enc(badAuth))).toBeNull();
    const fb = vi.fn();
    const sign = vi.fn(() => sig);
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected fetch"));
    const preview = {
      action: "login" as const,
      domain: "example.com",
      k1,
      requestUrl: badAuth,
    };
    await expect(L.submitLnurlAuth({ preview, sign }, fb)).rejects.toThrow(
      "HTTPS",
    );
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
      L.fetchLnurlJson("https://example.com/pay", fb),
    ).rejects.toThrow("HTTPS");
    expect(fb).not.toHaveBeenCalled();
  });
  it("verifies LUD-06 BOLT11 amounts and ignores foreign previews", async () => {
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
  });
  it("parses and submits LNURL-auth without direct retry after fallback HTTP failure", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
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
    expect(called.searchParams.get("key")).toBe(sig.publicKeyHex);
    expect(called.searchParams.get("sig")).toBe(sig.signatureHex);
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
