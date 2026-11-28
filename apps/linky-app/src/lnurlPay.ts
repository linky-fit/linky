import * as lnurl from "@linky-fit/linkshu";
import { lnurlProxyFallback } from "@linky-fit/linky-core/lib/lnurlPay";
import { isNativePlatform } from "./platform/runtime";
export {
  LnurlTagMismatchError,
  getLnurlPayDisplayText,
  inferLightningAddressFromLnurlTarget,
  isLightningAddress,
  isLnurlPayTarget,
  isLnurlWithdrawTarget,
  resolveLnurlPayRequestUrl,
} from "@linky-fit/linkshu";
export type {
  LnurlPaySuccessAction,
  LnurlPayInvoiceResult,
  LnurlWithdrawPreview,
  LnurlPayPreview,
} from "@linky-fit/linkshu";
/** The LNURL proxy's origin, as `AppConfig.lnurlProxyOrigin`. */
export const lnurlProxyOrigin = (): string | null => {
  if (typeof window === "undefined") return null;
  return isNativePlatform() ? "https://app.linky.fit" : "";
};

const fallback: lnurl.LnurlFallback = (url) =>
  lnurlProxyFallback(lnurlProxyOrigin())(url);
export const fetchLnurlPayPreview = (target: string) =>
  lnurl.fetchLnurlPayPreview(target, fallback);
export const fetchLnurlInvoiceForTarget = (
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
export const fetchLnurlWithdrawPreview = (target: string) =>
  lnurl.fetchLnurlWithdrawPreview(target, fallback);
export const redeemLnurlWithdraw = (
  args: Parameters<typeof lnurl.redeemLnurlWithdraw>[0],
) => lnurl.redeemLnurlWithdraw(args, fallback);
