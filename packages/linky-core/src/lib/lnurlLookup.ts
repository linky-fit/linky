import {
  fetchLnurlPayPreview,
  fetchLnurlWithdrawPreview,
  type LnurlPayPreview,
  type LnurlWithdrawPreview,
} from "@linky-fit/linkshu";
import type { Translate } from "../i18n/index";
import { sleep } from "../utils/time";
import { getUnknownErrorMessage } from "../utils/unknown";
import { lnurlProxyFallback } from "./lnurlPay";

const LOOKUP_LIMIT_MS = 10_000;
const PREVIEW_REUSE_MS = 60_000;

class LnurlLookupTimeoutError extends Error {}

/** For lookups only: a payment or withdraw callback that is slow may still have gone through. */
const withinLookupLimit = <A>(lookup: Promise<A>): Promise<A> =>
  Promise.race([
    lookup,
    sleep(LOOKUP_LIMIT_MS).then((): never => {
      throw new LnurlLookupTimeoutError();
    }),
  ]);

/** Why a lookup failed, for the user. */
export const lnurlLookupErrorMessage = (
  error: unknown,
  t: Translate,
): string =>
  error instanceof LnurlLookupTimeoutError
    ? t("lnurlLookupTimeout")
    : getUnknownErrorMessage(error, "LNURL error");

export const loadLnurlWithdrawPreview = (
  target: string,
  proxyOrigin: string | null,
): Promise<LnurlWithdrawPreview> =>
  withinLookupLimit(
    fetchLnurlWithdrawPreview(target, lnurlProxyFallback(proxyOrigin)),
  );

interface PreviewLookup {
  readonly request: Promise<LnurlPayPreview>;
  /** Null while the request is in flight. */
  loaded: { readonly preview: LnurlPayPreview; readonly atMs: number } | null;
}

const lookups = new Map<string, PreviewLookup>();

const lookupKey = (target: string, proxyOrigin: string | null): string =>
  JSON.stringify([target, proxyOrigin]);

const reusableLookup = (key: string): PreviewLookup | undefined => {
  const oldestMs = Date.now() - PREVIEW_REUSE_MS;
  for (const [stored, { loaded }] of lookups) {
    if (loaded !== null && loaded.atMs <= oldestMs) lookups.delete(stored);
  }
  return lookups.get(key);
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
    request: withinLookupLimit(
      fetchLnurlPayPreview(target, lnurlProxyFallback(proxyOrigin)),
    ),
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
