import { fetchLnurlPayPreview, type LnurlPayPreview } from "@linky-fit/linkshu";
import { lnurlProxyFallback } from "./lnurlPay";

const PREVIEW_REUSE_MS = 60_000;

interface PreviewLookup {
  readonly request: Promise<LnurlPayPreview>;
  /** Null while the request is in flight. */
  loaded: { readonly preview: LnurlPayPreview; readonly atMs: number } | null;
}

const lookups = new Map<string, PreviewLookup>();

const lookupKey = (target: string, proxyOrigin: string | null): string =>
  JSON.stringify([target, proxyOrigin]);

const reusableLookup = (key: string): PreviewLookup | null => {
  const lookup = lookups.get(key);
  if (!lookup) return null;
  const expired =
    lookup.loaded !== null &&
    Date.now() - lookup.loaded.atMs >= PREVIEW_REUSE_MS;
  return expired ? null : lookup;
};

/** The one amount the target accepts, or null when the payer chooses it. */
export const lnurlPayFixedAmountSat = (
  preview: LnurlPayPreview,
): number | null =>
  preview.minSendableSat === preview.maxSendableSat
    ? preview.minSendableSat
    : null;

/** The target's preview loaded within the last minute, if there is one. */
export const recentLnurlPayPreview = (
  target: string,
  proxyOrigin: string | null,
): LnurlPayPreview | null =>
  reusableLookup(lookupKey(target, proxyOrigin))?.loaded?.preview ?? null;

/**
 * The target's preview, shared with a lookup in flight and reused for a
 * minute. A fixed amount can be priced in fiat and change between lookups, so
 * it is asked for again each time.
 */
export const loadLnurlPayPreview = (
  target: string,
  proxyOrigin: string | null,
): Promise<LnurlPayPreview> => {
  const key = lookupKey(target, proxyOrigin);
  const reusable = reusableLookup(key);
  if (reusable) return reusable.request;

  const lookup: PreviewLookup = {
    request: fetchLnurlPayPreview(target, lnurlProxyFallback(proxyOrigin)),
    loaded: null,
  };
  lookups.set(key, lookup);
  lookup.request.then(
    (preview) => {
      if (lnurlPayFixedAmountSat(preview) !== null) lookups.delete(key);
      else lookup.loaded = { preview, atMs: Date.now() };
    },
    () => lookups.delete(key),
  );
  return lookup.request;
};
