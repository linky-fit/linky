import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { useEffect } from "react";

/** Restarts into the identity another device made active once its synced row arrives. */
export function SyncedIdentityAdoption() {
  const { secrets, lifecycle } = useAtomValue(platformAtom);
  const nsec = sessionSecrets(useAtomValue(sessionAtom))?.nsec ?? "";
  const identity = useSyncedNostrIdentityToAdopt(nsec);
  useEffect(() => {
    if (identity === null) return;
    reportAppLog({
      tag: "identity.syncedAdopted",
      summary: `Restarting into the ${identity.source} identity another device made active`,
      payload: { source: identity.source },
    });
    void secrets
      .persistActiveNsec({
        identitySource: identity.source,
        nsec: identity.nsec,
        switchedAtSec: identity.switchedAtSec,
      })
      .then(() => lifecycle.reload());
  }, [identity, lifecycle, secrets]);
  return null;
}
