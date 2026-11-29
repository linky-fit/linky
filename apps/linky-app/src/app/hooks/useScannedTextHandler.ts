import {
  useScannedTextHandler as useCoreScannedTextHandler,
  type UseScannedTextHandlerParams,
} from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { navigateTo } from "../../hooks/useRouting";
import { lnurlProxyOrigin } from "../../lnurlPay";

/** `useScannedTextHandler` over the hash routes and this shell's LNURL proxy. */
export const useScannedTextHandler = <TContact extends ContactRowLike>(
  params: Omit<
    UseScannedTextHandlerParams<TContact>,
    "lnurlProxyOrigin" | "navigate"
  >,
) =>
  useCoreScannedTextHandler({
    ...params,
    lnurlProxyOrigin: lnurlProxyOrigin(),
    navigate: navigateTo,
  });
