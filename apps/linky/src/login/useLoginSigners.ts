import { useAtomValue } from "@linky-fit/linkstr-react";
import { useLnurlAuth } from "@linky-fit/linky-core/react/login/useLnurlAuth";
import { useSiteLogin } from "@linky-fit/linky-core/react/login/useSiteLogin";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { loginCommandsAtom } from "@linky-fit/linky-core/state/shell/confirmations";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { useCallback, useMemo } from "react";
import { leaveApp } from "../platform/leaveApp";

// A denied site that the browser cannot open gives up on its own.
const leaveAppForDenial = (url: string) => void leaveApp(url).catch(() => {});

/**
 * The LNURL-auth and site login signers: hands their answers to the login
 * dialogs through `loginCommandsAtom` and returns what opens a request.
 */
export const useLoginSigners = () => {
  const { config } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const lnurlAuth = useLnurlAuth({
    currentNsec: useAtomValue(currentNsecAtom),
    lnurlProxyOrigin: useCallback(
      () => config.lnurlProxyOrigin,
      [config.lnurlProxyOrigin],
    ),
    setStatus,
    t,
  });
  const siteLogin = useSiteLogin({
    isRelayUrl: useMemo(
      () => makeNostrRelays(config.nostrRelays).isRelayUrl,
      [config.nostrRelays],
    ),
    handOff: leaveApp,
    navigate: leaveAppForDenial,
    setStatus,
    t,
  });
  useProvideOwnerCommands(loginCommandsAtom, {
    closeLnurlAuthConfirmation: lnurlAuth.closeLnurlAuthConfirmation,
    closeSiteLoginConfirmation: siteLogin.closeSiteLoginConfirmation,
    confirmLnurlAuth: lnurlAuth.confirmLnurlAuth,
    confirmSiteLogin: siteLogin.confirmSiteLogin,
  });
  return {
    requestLinkauthLogin: siteLogin.requestLinkauthLogin,
    requestLnurlAuthConfirmation: lnurlAuth.requestLnurlAuthConfirmation,
    requestSiteLoginConfirmation: siteLogin.requestSiteLoginConfirmation,
  };
};
