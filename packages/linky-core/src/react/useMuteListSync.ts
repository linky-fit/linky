import {
  muteListWatchAtom,
  muteListWatchHandlerAtom,
  useAtomMount,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import React from "react";
import { hasMergedMuteList, recordMuteListMerged } from "../lib/blockList";
import { platformAtom } from "../state/platform";
import {
  mergeWatchedMuteListAtom,
  syncMuteListAtom,
} from "../state/contacts/muteList";

interface UseMuteListSyncParams {
  /** Nostr may start: the account is hydrated, its identity settled and the browser online. */
  enabled: boolean;
  /** The identity's pubkey; a new identity merges its own mute list too. */
  pubkey: string | null;
  /** A new value retries a start merge that could not fetch the list. */
  retryKey?: number;
}

/**
 * Merges the identity's newest mute list into the block list on each start,
 * and every newer list for the rest of the session, publishing the result
 * when it differs from the list. `muteListSynced` holds the inbox only until
 * this device's first merge for the identity has run; `startSyncSettled`
 * turns true once this start's sync for the identity finished, whether or
 * not the relays answered.
 */
export const useMuteListSync = ({
  enabled,
  pubkey,
  retryKey,
}: UseMuteListSyncParams) => {
  const { kv } = useAtomValue(platformAtom);
  const syncMuteList = useAtomValue(syncMuteListAtom);
  const mergeWatchedMuteList = useAtomValue(mergeWatchedMuteListAtom);
  const setWatchHandler = useAtomSet(muteListWatchHandlerAtom);
  useAtomMount(muteListWatchAtom);
  const [synced, setSynced] = React.useState<{
    pubkey: string;
    merged: boolean;
    retryKey: number | undefined;
  } | null>(null);
  const syncedPubkey = synced?.pubkey ?? null;

  const mergedBefore = React.useMemo(
    () => pubkey !== null && hasMergedMuteList(kv, pubkey),
    [kv, pubkey],
  );

  React.useEffect(() => {
    if (!enabled || pubkey === null) return;
    if (
      synced?.pubkey === pubkey &&
      (synced.merged || synced.retryKey === retryKey)
    )
      return;
    void syncMuteList().then((merged) => {
      if (merged) recordMuteListMerged(kv, pubkey);
      setSynced({ pubkey, merged, retryKey });
    });
  }, [enabled, kv, pubkey, retryKey, syncMuteList, synced]);

  React.useEffect(() => {
    if (!enabled || pubkey === null) return;
    setWatchHandler({ onList: mergeWatchedMuteList });
    return () => setWatchHandler(null);
  }, [enabled, mergeWatchedMuteList, pubkey, setWatchHandler]);

  const startSyncSettled = pubkey !== null && syncedPubkey === pubkey;
  return { muteListSynced: mergedBefore || startSyncSettled, startSyncSettled };
};
