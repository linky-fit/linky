import {
  useLnurlPayPreview as useCoreLnurlPayPreview,
  type LnurlPayPreviewResult,
} from "@linky-fit/linky-core/react/wallet/useLnurlPayPreview";
import { lnurlProxyOrigin } from "../lnurlPay";

export {
  getLnurlPayAmountRangeError,
  type LnurlPayPreviewResult,
} from "@linky-fit/linky-core/react/wallet/useLnurlPayPreview";

/** `useLnurlPayPreview` through this shell's LNURL proxy. */
export const useLnurlPayPreview = (
  paymentTarget: string,
): LnurlPayPreviewResult =>
  useCoreLnurlPayPreview(paymentTarget, lnurlProxyOrigin());
