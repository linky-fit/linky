import { useAtomValue } from "@linky-fit/linkstr-react";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { useEffect, useRef } from "react";
import {
  identityChangeAbandoned,
  stopBeaconBeforeIdentityChange,
} from "../beacon/identityChange";
import { finishedIdentitySwitchAtom } from "../settings/identity/pendingIdentitySync";
import { adoptSyncedIdentity } from "./adoptSyncedIdentity";

/**
 * Restarts into the identity another device made active once its synced row
 * arrives, trying once per launch; not in a launch that finished this
 * device's own switch, whose row may not have replaced the older one yet.
 */
export function SyncedIdentityAdoption() {
  const { secrets, kv, lifecycle } = useAtomValue(platformAtom);
  const nsec = sessionSecrets(useAtomValue(sessionAtom))?.nsec ?? "";
  const identity = useSyncedNostrIdentityToAdopt(nsec);
  const finishedOwnSwitch = useAtomValue(finishedIdentitySwitchAtom);
  const attempted = useRef(false);
  useEffect(() => {
    if (identity === null || finishedOwnSwitch || attempted.current) return;
    attempted.current = true;
    // A beacon that does not confirm its stop leaves the adoption to the next launch.
    void stopBeaconBeforeIdentityChange(kv).then(async (stopped) => {
      if (
        stopped &&
        !(await adoptSyncedIdentity({ secrets, kv, lifecycle }, identity))
      )
        identityChangeAbandoned();
    });
  }, [identity, kv, lifecycle, finishedOwnSwitch, secrets]);
  return null;
}
