import type { NostrIdentityRecord } from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { externalSignerAtom } from "../state/session/session";
import React from "react";
import {
  syncedNostrIdentityMatchesLocal,
  toSyncedNostrIdentity,
  type SyncedNostrIdentity,
} from "../lib/syncedNostrIdentity";
import { platformAtom } from "../state/platform";
import { identityRepositoryAtom } from "../state/session/store";
import {
  getInitialNostrIdentitySource,
  getInitialNostrIdentitySwitchedAtSec,
} from "../utils/storage";

/** The synced active Nostr identity row, kept current; null until one syncs. */
export const useSyncedNostrIdentityRow = (): NostrIdentityRecord | null => {
  const { current, subscribe } = useAtomSuspense(identityRepositoryAtom).value;
  const source = React.useMemo(
    () => ({ all: current, subscribe }),
    [current, subscribe],
  );
  return useLiveValue<NostrIdentityRecord | null>(source, null);
};

/** The identity another device made active while this device runs on a different one; null otherwise. */
export const useSyncedNostrIdentityToAdopt = (
  currentNsec: string,
): SyncedNostrIdentity | null => {
  const { kv } = useAtomValue(platformAtom);
  const row = useSyncedNostrIdentityRow();
  const signer = useAtomValue(externalSignerAtom);
  return React.useMemo(() => {
    if (signer) return null;
    const synced = row === null ? null : toSyncedNostrIdentity(row);
    if (synced === null) return null;
    const local = {
      nsec: currentNsec,
      source: getInitialNostrIdentitySource(kv),
      switchedAtSec: getInitialNostrIdentitySwitchedAtSec(kv),
    };
    return syncedNostrIdentityMatchesLocal(synced, local) ? null : synced;
  }, [currentNsec, kv, row, signer]);
};
