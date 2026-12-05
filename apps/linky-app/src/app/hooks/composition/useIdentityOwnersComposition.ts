import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import type { Lang, Translate } from "@linky-fit/linky-core/i18n/index";
import { persistSyncedActiveNostrIdentity } from "../../../platform/identitySecrets";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { identityCommandsAtom } from "@linky-fit/linky-core/state/session/identity";
import { stopBeaconForIdentityChange } from "../../lib/beaconStore";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import {
  useIdentityRepository,
  useAppOwnerId,
  useInboxCursorsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useProfileAuthDomain } from "../useProfileAuthDomain";

interface UseIdentityOwnersCompositionParams {
  currentNsec: string;
  lang: Lang;
  pushToast: (message: string) => void;
  t: Translate;
}

/**
 * The app owner and the synced Nostr identity. Every shard the session
 * needs is subscribed by the store itself, so nothing here names an owner.
 */
export const useIdentityOwnersComposition = ({
  currentNsec,
  lang,
  pushToast,
  t,
}: UseIdentityOwnersCompositionParams) => {
  const { lifecycle } = useAtomValue(platformAtom);
  const identityRepository = useIdentityRepository();
  const inboxCursors = useInboxCursorsRepository();
  const appOwnerId: string = useAppOwnerId();
  const appOwnerIdRef = useLatest<string | null>(appOwnerId);

  const profileAuth = useProfileAuthDomain({
    currentNsec,
    identityRepository,
    inboxCursors,
    lang,
    pushToast,
    t,
  });

  useProvideOwnerCommands(identityCommandsAtom, {
    answerPendingIdentitySwitch: profileAuth.answerPendingIdentitySwitch,
    requestLogout: profileAuth.requestLogout,
    requestPasteNostrKeys: profileAuth.requestPasteNostrKeys,
    removeAttachedIdentity: profileAuth.removeAttachedIdentity,
    switchToAttachedIdentity: profileAuth.switchToAttachedIdentity,
    switchToDefaultIdentity: profileAuth.switchToDefaultIdentity,
  });

  const syncedNostrIdentityToAdopt = useSyncedNostrIdentityToAdopt(currentNsec);
  const syncedNostrIdentityMatchesLocal = syncedNostrIdentityToAdopt === null;

  React.useEffect(() => {
    if (!syncedNostrIdentityToAdopt) return;

    stopBeaconForIdentityChange();
    void persistSyncedActiveNostrIdentity({
      identitySource: syncedNostrIdentityToAdopt.source,
      nsec: syncedNostrIdentityToAdopt.nsec,
      switchedAtSec: syncedNostrIdentityToAdopt.switchedAtSec,
    }).then(() => lifecycle.reload());
  }, [lifecycle, syncedNostrIdentityToAdopt]);

  return {
    ...profileAuth,
    appOwnerId,
    appOwnerIdRef,
    currentNsec,
    syncedNostrIdentityMatchesLocal,
  };
};
