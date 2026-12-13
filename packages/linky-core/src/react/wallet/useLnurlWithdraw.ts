import { redeemLnurlWithdraw } from "@linky-fit/linkshu";
import { Result } from "effect";
import type { Translate } from "../../i18n/index";
import { lnurlProxyFallback } from "../../lib/lnurlPay";
import { platformAtom } from "../../state/platform";
import * as Conf from "../../state/shell/confirmations";
import { normalizeMintUrl } from "../../utils/mint";
import { formatErrorStatus as fmtErr, useRegistry } from "../helpers";
import type { SetStatus } from "./paymentUi";
import type { useTopupFlow as useTF } from "./useTopupFlow";

const { pendingLnurlWithdrawAtom: reqA, lnurlWithdrawBusyAtom: busyA } = Conf;
export const useLnurlWithdraw = (p: {
  defaultMintUrl: string | null;
  setStatus: SetStatus;
  startBackgroundTopup: ReturnType<typeof useTF>["startBackgroundTopup"];
  t: Translate;
}) => {
  const { t, setStatus: set } = p;
  const reg = useRegistry();
  return {
    closeLnurlWithdrawConfirmation: () =>
      void (!reg.get(busyA) && reg.set(reqA, null)),
    confirmLnurlWithdraw: async () => {
      const req = reg.get(reqA);
      if (!req || reg.get(busyA)) return;
      const { config: cfg } = reg.get(platformAtom);
      const mint = normalizeMintUrl(p.defaultMintUrl ?? cfg.mainMintUrl);
      if (!mint) return set(t("topupInvoiceFailed"));
      reg.set(busyA, true);
      try {
        set(t("lnurlWithdrawPreparing"));
        const { amountSat, callback, k1 } = req;
        const res = await p.startBackgroundTopup({ amountSat, mint });
        if (Result.isFailure(res)) return set(fmtErr(t, res.failure));
        const fb = lnurlProxyFallback(cfg.lnurlProxyOrigin);
        const invoice = res.success.invoice;
        await redeemLnurlWithdraw({ callback, invoice, k1 }, fb);
        reg.set(reqA, null);
        set(t("lnurlWithdrawPending"));
      } catch (e) {
        set(fmtErr(t, e, t("lnurlWithdrawFailed")));
      } finally {
        reg.set(busyA, false);
      }
    },
  };
};
