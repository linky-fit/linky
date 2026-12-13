import {
  fetchLnurlPayPreview,
  type LnurlPayPreview as Preview,
} from "@linky-fit/linkshu";
import { useEffect, useState } from "react";
import type { Translate } from "../../i18n/index";
import { lnurlProxyFallback } from "../../lib/lnurlPay";

type St = { error: string | null; preview: Preview | null; target: string };
const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e ?? "")) || "LNURL error";
export const useLnurlPayPreview = (raw: string, proxyOrigin: string | null) => {
  const [st, setSt] = useState<St>({ error: null, preview: null, target: "" });
  const target = raw.trim();
  const loaded = target !== "" && st.target === target;
  const preview = loaded ? st.preview : null;
  useEffect(() => {
    if (!target) return;
    const ac = new AbortController();
    const put = (p: Preview | null, error: string | null) =>
      !ac.signal.aborted && setSt({ error, preview: p, target });
    void fetchLnurlPayPreview(target, lnurlProxyFallback(proxyOrigin)).then(
      (p) => put(p, null),
      (e: unknown) => put(null, errMsg(e)),
    );
    return () => ac.abort();
  }, [proxyOrigin, target]);
  const min = preview?.minSendableSat;
  return {
    error: loaded ? st.error : null,
    fixedAmountSat: preview && min === preview.maxSendableSat ? min : null,
    loading: target !== "" && !loaded,
    preview,
  };
};
export const getLnurlPayAmountRangeError = (
  p: Preview | null,
  amt: number,
  t: Translate,
) =>
  !p || !Number.isFinite(amt) || amt <= 0
    ? null
    : amt < p.minSendableSat
      ? t("lnurlPayAmountTooLow").replace("{min}", `${p.minSendableSat}`)
      : amt > p.maxSendableSat
        ? t("lnurlPayAmountTooHigh").replace("{max}", `${p.maxSendableSat}`)
        : null;
