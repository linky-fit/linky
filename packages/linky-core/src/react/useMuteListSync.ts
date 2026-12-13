import * as LR from "@linky-fit/linkstr-react";
import React from "react";
import { hasMergedMuteList, recordMuteListMerged } from "../lib/blockList";
import * as ML from "../state/contacts/muteList";
import { platformAtom } from "../state/platform";

export const useMuteListSync = ({
  enabled,
  pubkey,
  retryKey,
}: {
  enabled: boolean;
  pubkey: string | null;
  retryKey?: number;
}) => {
  const { kv } = LR.useAtomValue(platformAtom);
  const sync = LR.useAtomValue(ML.syncMuteListAtom);
  const merge = LR.useAtomValue(ML.mergeWatchedMuteListAtom);
  const setH = LR.useAtomSet(LR.muteListWatchHandlerAtom);
  LR.useAtomMount(LR.muteListWatchAtom);
  const [synced, setSynced] = React.useState<{
    pubkey: string;
    merged: boolean;
    retryKey: number | undefined;
  } | null>(null);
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
    void sync().then((merged) => {
      if (merged) recordMuteListMerged(kv, pubkey);
      setSynced({ pubkey, merged, retryKey });
    });
  }, [enabled, kv, pubkey, retryKey, sync, synced]);

  React.useEffect(() => {
    if (!enabled || pubkey === null) return;
    setH({ onList: merge });
    return () => setH(null);
  }, [enabled, merge, pubkey, setH]);

  const startSyncSettled = pubkey !== null && synced?.pubkey === pubkey;
  return { muteListSynced: mergedBefore || startSyncSettled, startSyncSettled };
};
