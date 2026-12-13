import { useAtom } from "@linky-fit/linkstr-react";
import { useEffect, useRef } from "react";
import type { Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import { submitLnurlAuth, type LnurlAuthPreview } from "../../lib/lnurlAuth";
import * as C from "../../state/shell/confirmations";
import { getUnknownErrorMessage } from "../../utils/unknown";

const log = (k: string, v: string, p: LnurlAuthPreview, error?: string) =>
  reportAppLog({
    tag: `lnurlAuth.${k}`,
    summary: `LNURL-auth ${p.action} ${v} ${p.domain}`,
    links: { lnurlAuthChallenge: p.k1 },
    payload: { action: p.action, domain: p.domain, ...(error && { error }) },
  });
export const useLnurlAuth = (s: {
  currentNsec: string | null;
  lnurlProxyOrigin: () => string | null;
  setStatus: (status: string | null) => void;
  t: Translate;
}) => {
  const [p, setP] = useAtom(C.pendingLnurlAuthAtom);
  const [busy, setB] = useAtom(C.lnurlAuthBusyAtom);
  const [done, setD] = useAtom(C.lnurlAuthDoneAtom);
  const tm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(tm.current), []);
  return {
    lnurlAuthIsBusy: busy,
    lnurlAuthIsDone: done,
    pendingLnurlAuthConfirmation: p,
    requestLnurlAuthConfirmation: (x: LnurlAuthPreview) =>
      void (log("requested", "requested by", x), setP(x)),
    closeLnurlAuthConfirmation: () => void (!busy && !done && setP(null)),
    confirmLnurlAuth: async () => {
      if (!p || busy || done) return;
      const { t, currentNsec: nsec, lnurlProxyOrigin: proxyOrigin } = s;
      const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
      if (!nsec) return err(t("lnurlAuthUnavailable"));
      setB(true);
      try {
        await submitLnurlAuth({ nsec, preview: p, proxyOrigin });
        clearTimeout(tm.current);
        setD(true);
        tm.current = setTimeout(() => (setD(false), setP(null)), 2400);
        log("approved", "accepted by", p);
      } catch (e) {
        const msg = getUnknownErrorMessage(e, t("lnurlAuthFailed"));
        void (err(msg), log("failed", "failed at", p, msg));
      } finally {
        setB(false);
      }
    },
  };
};
