import type { NostrIdentityRecord } from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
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

export const useSyncedNostrIdentityToAdopt = (
  currentNsec: string,
): SyncedNostrIdentity | null => {
  const { kv } = useAtomValue(platformAtom);
  const { current, subscribe } = useAtomSuspense(identityRepositoryAtom).value;
  const source = React.useMemo(
    () => ({ all: current, subscribe }),
    [current, subscribe],
  );
  const row = useLiveValue<NostrIdentityRecord | null>(source, null);
  return React.useMemo(() => {
    const synced = row === null ? null : toSyncedNostrIdentity(row);
    if (!synced) return null;
    return syncedNostrIdentityMatchesLocal(synced, {
      nsec: currentNsec,
      source: getInitialNostrIdentitySource(kv),
      switchedAtSec: getInitialNostrIdentitySwitchedAtSec(kv),
    })
      ? null
      : synced;
  }, [currentNsec, kv, row]);
};
