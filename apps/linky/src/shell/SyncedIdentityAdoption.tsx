import { useAtomValue } from "@linky-fit/linkstr-react";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { useEffect, useRef } from "react";
import { adoptSyncedIdentity } from "./adoptSyncedIdentity";

/** Restarts into the identity another device made active once its synced row arrives, trying once per launch. */
export function SyncedIdentityAdoption() {
  const { secrets, kv, lifecycle } = useAtomValue(platformAtom);
  const nsec = sessionSecrets(useAtomValue(sessionAtom))?.nsec ?? "";
  const identity = useSyncedNostrIdentityToAdopt(nsec);
  const attempted = useRef(false);
  useEffect(() => {
    if (identity === null || attempted.current) return;
    attempted.current = true;
    void adoptSyncedIdentity({ secrets, kv, lifecycle }, identity);
  }, [identity, kv, lifecycle, secrets]);
  return null;
}
