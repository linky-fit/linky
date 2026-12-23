import { useEffect, useState } from "react";
import type { LnurlPayPreview } from "@linky-fit/linkshu";
import {
  lnurlPayFixedAmountSat,
  loadLnurlPayPreview,
  recentLnurlPayPreview,
} from "../../lib/lnurlPayPreview";
import type { Translate } from "../../i18n/index";

interface PreviewState {
  error: string | null;
  preview: LnurlPayPreview | null;
  target: string;
}

export interface LnurlPayPreviewResult {
  error: string | null;
  /** Set when the target accepts exactly one amount (minSendable === maxSendable). */
  fixedAmountSat: number | null;
  loading: boolean;
  preview: LnurlPayPreview | null;
  /** Looks the target up again after an error. */
  retry: () => void;
}

/**
 * Loads the LNURL-pay request for a lightning address or LNURL target so the
 * payment form can prefill a fixed amount and validate against min/max before
 * the user submits. A preview another screen just loaded is there from the
 * first render. Pass an empty target to keep the preview idle. Requests
 * the device cannot make directly go through the LNURL proxy at `proxyOrigin`.
 */
export const useLnurlPayPreview = (
  paymentTarget: string,
  proxyOrigin: string | null,
): LnurlPayPreviewResult => {
  const target = paymentTarget.trim();
  const [state, setState] = useState<PreviewState>(() => {
    const preview = recentLnurlPayPreview(target, proxyOrigin);
    return { error: null, preview, target: preview ? target : "" };
  });
  const [attempt, setAttempt] = useState(0);

  const loaded = state.target === target;
  const loading = target !== "" && !loaded;
  const preview = target !== "" && loaded ? state.preview : null;
  const error = target !== "" && loaded ? state.error : null;

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    loadLnurlPayPreview(target, proxyOrigin)
      .then((next) => {
        if (cancelled) return;
        setState({ error: null, preview: next, target });
      })
      .catch((unknownError: unknown) => {
        if (cancelled) return;
        const message =
          unknownError instanceof Error
            ? unknownError.message
            : String(unknownError ?? "");
        setState({
          error: message || "LNURL error",
          preview: null,
          target,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, proxyOrigin, target]);

  const retry = () => {
    setState({ error: null, preview: null, target: "" });
    setAttempt((current) => current + 1);
  };

  const fixedAmountSat = preview && lnurlPayFixedAmountSat(preview);

  return { error, fixedAmountSat, loading, preview, retry };
};

export const getLnurlPayAmountRangeError = (
  preview: LnurlPayPreview | null,
  amountSat: number,
  t: Translate,
): string | null => {
  if (!preview || !Number.isFinite(amountSat) || amountSat <= 0) return null;
  if (amountSat < preview.minSendableSat) {
    return t("lnurlPayAmountTooLow").replace(
      "{min}",
      String(preview.minSendableSat),
    );
  }
  if (amountSat > preview.maxSendableSat) {
    return t("lnurlPayAmountTooHigh").replace(
      "{max}",
      String(preview.maxSendableSat),
    );
  }
  return null;
};
