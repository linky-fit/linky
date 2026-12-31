import {
  newSignerConnectionId,
  type NostrConnectRequest,
} from "@linky-fit/linkstr";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useLnurlAuth } from "@linky-fit/linky-core/react/login/useLnurlAuth";
import { useSiteLogin } from "@linky-fit/linky-core/react/login/useSiteLogin";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { appConnectionRequestAtom } from "@linky-fit/linky-core/state/connectedApps/server";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNsecAtom,
  externalSignerAtom,
} from "@linky-fit/linky-core/state/session/session";
import { loginCommandsAtom } from "@linky-fit/linky-core/state/shell/confirmations";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { useCallback, useMemo } from "react";
import { leaveApp } from "../platform/leaveApp";

// A denied site that the browser cannot open gives up on its own.
const leaveAppForDenial = (url: string) => void leaveApp(url).catch(() => {});

/**
 * The LNURL-auth and site login signers and the requests to connect an app: hands their answers to the login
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
  const isRelayUrl = useMemo(
    () => makeNostrRelays(config.nostrRelays).isRelayUrl,
    [config.nostrRelays],
  );
  const siteLogin = useSiteLogin({
    isRelayUrl,
    handOff: leaveApp,
    navigate: leaveAppForDenial,
    setStatus,
    t,
  });
  const external = useAtomValue(externalSignerAtom) !== null;
  const setAppConnectionRequest = useAtomSet(appConnectionRequestAtom);
  const requestAppConnection = useCallback(
    (link: NostrConnectRequest) => {
      const relays = link.relays.filter(isRelayUrl);
      if (external) setStatus(t("connectedAppsExternalSigner"));
      else if (relays.length === 0) setStatus(t("connectAppUndelivered"));
      else
        setAppConnectionRequest({
          id: newSignerConnectionId(),
          link,
          relays,
          phase: "confirm",
        });
    },
    [external, isRelayUrl, setAppConnectionRequest, setStatus, t],
  );
  useProvideOwnerCommands(loginCommandsAtom, {
    closeLnurlAuthConfirmation: lnurlAuth.closeLnurlAuthConfirmation,
    closeSiteLoginConfirmation: siteLogin.closeSiteLoginConfirmation,
    confirmLnurlAuth: lnurlAuth.confirmLnurlAuth,
    confirmSiteLogin: siteLogin.confirmSiteLogin,
  });
  return {
    requestAppConnection,
    requestLinkauthLogin: siteLogin.requestLinkauthLogin,
    requestLnurlAuthConfirmation: lnurlAuth.requestLnurlAuthConfirmation,
    requestSiteLoginConfirmation: siteLogin.requestSiteLoginConfirmation,
  };
};
