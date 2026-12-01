import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import {
  lnurlAuthBusyAtom,
  lnurlAuthDoneAtom,
  loginCommandsAtom,
  pendingLnurlAuthAtom,
  pendingSiteLoginAtom,
  siteLoginBusyAtom,
  siteLoginDoneAtom,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { LnurlAuthDialog } from "./LnurlAuthDialog";
import { SiteLoginDialog } from "./SiteLoginDialog";

const phaseOf = (busy: boolean, done: boolean) =>
  done ? "done" : busy ? "busy" : "confirm";

/** The pending site login or LNURL-auth request, waiting for the user to approve it; null when there is none. */
export function LoginOverlay() {
  const { t } = useTranslation();
  const commands = useAtomValue(loginCommandsAtom);
  const pendingLnurlAuth = useAtomValue(pendingLnurlAuthAtom);
  const lnurlAuthPhase = phaseOf(
    useAtomValue(lnurlAuthBusyAtom),
    useAtomValue(lnurlAuthDoneAtom),
  );
  const pendingSiteLogin = useAtomValue(pendingSiteLoginAtom);
  const siteLoginPhase = phaseOf(
    useAtomValue(siteLoginBusyAtom),
    useAtomValue(siteLoginDoneAtom),
  );
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  if (commands === null) return null;
  if (pendingSiteLogin)
    return (
      <SiteLoginDialog
        identity={{
          name: effectiveProfileName,
          npub,
          picture: effectiveProfilePicture,
        }}
        login={pendingSiteLogin}
        onClose={() => commands.read().closeSiteLoginConfirmation()}
        onConfirm={() => commands.read().confirmSiteLogin()}
        phase={siteLoginPhase}
        t={t}
      />
    );
  if (pendingLnurlAuth)
    return (
      <LnurlAuthDialog
        confirmation={pendingLnurlAuth}
        onClose={() => commands.read().closeLnurlAuthConfirmation()}
        onConfirm={() => commands.read().confirmLnurlAuth()}
        phase={lnurlAuthPhase}
        t={t}
      />
    );
  return null;
}
