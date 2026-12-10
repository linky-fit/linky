import { afterEach, describe, expect, it, vi } from "vitest";
import * as lnurl from "@linky-fit/linkshu";
import { lnurlProxyFallback } from "./lnurlPay";

/** The LNURL calls as the app makes them, through the proxy fallback; no proxy here. */
const fallback: lnurl.LnurlFallback = lnurlProxyFallback(null);
const fetchLnurlInvoiceForTarget = (
  target: string,
  amount: number,
  comment?: string,
  preview?: lnurl.LnurlPayPreview | null,
) =>
  lnurl.fetchLnurlInvoiceForTarget(
    target,
    amount,
    comment,
    fallback,
    preview ?? undefined,
  );

describe("fetchLnurlInvoiceForTarget fixed-amount re-quotes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const mockPayRequestThenInvoice = (fixedMsat: number) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          callback: "https://lnbits.cz/lnurlp/api/v1/lnurl/cb/KfCp5v",
          maxSendable: fixedMsat,
          metadata: '[["text/plain", "Fixed price"]]',
          minSendable: fixedMsat,
          tag: "payRequest",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ pr: `lnbc${fixedMsat * 10}p1testinvoice` }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    return fetchMock;
  };

  it("follows a slightly drifted fixed quote (fiat re-quote)", async () => {
    const fetchMock = mockPayRequestThenInvoice(4360500);

    await expect(
      fetchLnurlInvoiceForTarget("fixed@lnbits.cz", 4352),
    ).resolves.toMatchObject({ pr: "lnbc43605000p1testinvoice" });

    const invoiceUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(invoiceUrl.searchParams.get("amount")).toBe("4360500");
  });

  it("rejects a fixed quote that drifted too far from the confirmed amount", async () => {
    mockPayRequestThenInvoice(5000000);

    await expect(
      fetchLnurlInvoiceForTarget("fixed@lnbits.cz", 4352),
    ).rejects.toThrow("Amount out of LNURL range");
  });
});
