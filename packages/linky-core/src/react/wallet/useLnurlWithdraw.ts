import { redeemLnurlWithdraw } from "@linky-fit/linkshu";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { Result } from "effect";
import React from "react";
import type { Translate } from "../../i18n/index";
import { lnurlProxyFallback } from "../../lib/lnurlPay";
import { normalizeMintUrl } from "../../utils/mint";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { platformAtom } from "../../state/platform";
import {
  lnurlWithdrawBusyAtom,
  pendingLnurlWithdrawAtom,
} from "../../state/shell/confirmations";
import type { useTopupFlow } from "./useTopupFlow";

interface UseLnurlWithdrawParams {
  defaultMintUrl: string | null;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  startBackgroundTopup: ReturnType<typeof useTopupFlow>["startBackgroundTopup"];
  t: Translate;
}

/** An LNURL-withdraw the user confirmed, paid into a topup at the default mint. */
export const useLnurlWithdraw = ({
  defaultMintUrl,
  setStatus,
  startBackgroundTopup,
  t,
}: UseLnurlWithdrawParams) => {
  const [
    pendingLnurlWithdrawConfirmation,
    setPendingLnurlWithdrawConfirmation,
  ] = useAtom(pendingLnurlWithdrawAtom);
  const [lnurlWithdrawIsBusy, setLnurlWithdrawIsBusy] = useAtom(
    lnurlWithdrawBusyAtom,
  );
  const { config } = useAtomValue(platformAtom);

  const closeLnurlWithdrawConfirmation = React.useCallback(() => {
    if (lnurlWithdrawIsBusy) return;
    setPendingLnurlWithdrawConfirmation(null);
  }, [lnurlWithdrawIsBusy, setPendingLnurlWithdrawConfirmation]);

  const confirmLnurlWithdraw = React.useCallback(async () => {
    const pending = pendingLnurlWithdrawConfirmation;
    if (!pending || lnurlWithdrawIsBusy) return;
    const mintUrl = normalizeMintUrl(defaultMintUrl);
    if (!mintUrl) {
      setStatus(t("mintChooseDefault"));
      return;
    }
    setLnurlWithdrawIsBusy(true);
    try {
      setStatus(t("lnurlWithdrawPreparing"));
      const started = await startBackgroundTopup({
        amountSat: pending.amountSat,
        description: pending.description,
        mint: mintUrl,
      });
      if (Result.isFailure(started)) {
        setStatus(
          `${t("errorPrefix")}: ${getUnknownErrorMessage(started.failure, "unknown")}`,
        );
        return;
      }
      await redeemLnurlWithdraw(
        {
          callback: pending.callback,
          invoice: started.success.invoice,
          k1: pending.k1,
        },
        lnurlProxyFallback(config.lnurlProxyOrigin),
      );
      setPendingLnurlWithdrawConfirmation(null);
      setStatus(t("lnurlWithdrawPending"));
    } catch (error) {
      setStatus(
        `${t("errorPrefix")}: ${getUnknownErrorMessage(error, t("lnurlWithdrawFailed"))}`,
      );
    } finally {
      setLnurlWithdrawIsBusy(false);
    }
  }, [
    config,
    defaultMintUrl,
    lnurlWithdrawIsBusy,
    pendingLnurlWithdrawConfirmation,
    setStatus,
    startBackgroundTopup,
    t,
    setPendingLnurlWithdrawConfirmation,
    setLnurlWithdrawIsBusy,
  ]);

  return {
    closeLnurlWithdrawConfirmation,
    confirmLnurlWithdraw,
    lnurlWithdrawIsBusy,
    pendingLnurlWithdrawConfirmation,
    setPendingLnurlWithdrawConfirmation,
  };
};
