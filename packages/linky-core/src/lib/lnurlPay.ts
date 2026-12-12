import * as lnurl from "@linky-fit/linkshu";
export { inferLightningAddressFromLnurlTarget } from "@linky-fit/linkshu";
export const lnurlProxyFallback =
  (proxyOrigin: string | null): lnurl.LnurlFallback =>
  async (url) => {
    if (proxyOrigin === null) throw new Error("LNURL request failed");
    return fetch(`${proxyOrigin}/api/lnurlp?url=${encodeURIComponent(url)}`, {
      headers: { Accept: "application/json" },
    });
  };
export const makeLnurlInvoiceFetcher = (proxyOrigin: string | null) => {
  const fallback = lnurlProxyFallback(proxyOrigin);
  return (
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
};
