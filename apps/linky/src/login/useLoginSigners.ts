import { useAtomValue } from "@linky-fit/linkstr-react";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RS from "@linky-fit/linky-core/react/settings";
import * as SS from "@linky-fit/linky-core/state/session";
import { loginCommandsAtom } from "@linky-fit/linky-core/state/shell";
import { makeNostrRelays } from "@linky-fit/linky-core/utils";
import { useCallback, useMemo } from "react";
import { leaveApp } from "../platform/device";
const leaveAppForDenial = (url: string) => void leaveApp(url).catch(() => {});
export const useLoginSigners = () => {
  const { config } = useAtomValue(SS.platformAtom);
  const { t } = RM.useTranslation();
  const setStatus = RM.useSetStatus();
  const lnurl = RS.useLnurlAuth({
    currentNsec: useAtomValue(SS.currentNsecAtom),
    lnurlProxyOrigin: useCallback(
      () => config.lnurlProxyOrigin,
      [config.lnurlProxyOrigin],
    ),
    setStatus,
    t,
  });
  const site = RS.useSiteLogin({
    isRelayUrl: useMemo(
      () => makeNostrRelays(config.nostrRelays).isRelayUrl,
      [config.nostrRelays],
    ),
    handOff: leaveApp,
    navigate: leaveAppForDenial,
    setStatus,
    t,
  });
  RM.useProvideOwnerCommands(loginCommandsAtom, {
    closeLnurlAuthConfirmation: lnurl.closeLnurlAuthConfirmation,
    closeSiteLoginConfirmation: site.closeSiteLoginConfirmation,
    confirmLnurlAuth: lnurl.confirmLnurlAuth,
    confirmSiteLogin: site.confirmSiteLogin,
  });
  return {
    requestLinkauthLogin: site.requestLinkauthLogin,
    requestLnurlAuthConfirmation: lnurl.requestLnurlAuthConfirmation,
    requestSiteLoginConfirmation: site.requestSiteLoginConfirmation,
  };
};
