export { ContactId, TransactionId } from "@linky-fit/linky-core/lib/evoluIds";
import {
  type CashuOperationId,
  type CashuProofId,
  type NostrIdentityId,
} from "@linky-fit/linksync";
import {
  awaitDatabaseReady,
  type EvoluRun,
  type LinkyEvolu,
  LinkyEvoluSchema,
  normalizeEvoluRelayUrl,
} from "@linky-fit/linksync/evolu";
import { useCallback } from "react";
import { useDeferredOnlineReady } from "@linky-fit/linky/platform/useDeferredOnlineReady.web";
import { writePendingEvoluWipe } from "./utils/storage";
import { reloadAfterWalletWork } from "@linky-fit/linky/platform/pwaUpdate.web";
import {
  useEvoluDatabaseInfoState as useEvoluDatabaseInfoStateOf,
  useEvoluServerProbes as useEvoluServerProbesOf,
  useOpenedEvolu,
} from "@linky-fit/linky-core/react/settings/evolu";

export const normalizeEvoluServerUrl = normalizeEvoluRelayUrl;

export type { CashuTokenId } from "@linky-fit/linksync/evolu";
export type { CashuOperationId, CashuProofId, NostrIdentityId };

/** The database schema, legacy lane tables included; see `LinkyEvoluSchema`. */
export const Schema = LinkyEvoluSchema;

/**
 * Resolves once the database answers an uncached query (which Evolu does only
 * after moving Evolu 7's data in) and rejects promptly if Evolu refuses the
 * database.
 */
export const probeLocalDatabase = (
  evolu: LinkyEvolu,
  run: EvoluRun,
): Promise<void> => awaitDatabaseReady(evolu, run.deps.evoluError);

export {
  forgetChatShards,
  loadEvoluCurrentData,
  loadEvoluHistoryData,
  retryQuotaSync,
  subscribeEvoluHistoryMutationVersion,
  useEvoluLastError,
  useEvoluServers,
  useLinkyEvolu,
  useOpenedEvolu,
  type EvoluHistoryRow,
} from "@linky-fit/linky-core/react/settings/evolu";

/** The size of the database's main SQLite file in OPFS; 0 when it cannot be read. */
const readOpfsDatabaseBytes = async (evolu: LinkyEvolu): Promise<number> => {
  try {
    const root = await navigator.storage?.getDirectory?.();
    if (!root) return 0;

    const expectedDir = `.${evolu.name}`;

    let totalSize = 0;
    for await (const [name, handle] of root.entries()) {
      if (name === expectedDir && handle.kind === "directory") {
        for await (const [sub, subH] of handle.entries()) {
          if (sub === ".opaque" && subH.kind === "directory") {
            let maxSize = 0;
            for await (const [, fileH] of subH.entries()) {
              if (fileH.kind === "file") {
                const f = await fileH.getFile();
                if (f.size > maxSize) maxSize = f.size;
              }
            }
            totalSize = maxSize; // Take only the largest file (main SQLite)
          }
        }
        break;
      }
    }
    return totalSize;
  } catch {
    return 0;
  }
};

/** Marks a local database wipe for this account on the next boot and reloads once wallet work settles. */
export const useWipeEvoluStorage = (): (() => Promise<void>) => {
  const { evolu, memoryOnly } = useOpenedEvolu();
  return useCallback(async () => {
    if (!memoryOnly && !writePendingEvoluWipe(evolu.appOwner.id)) {
      throw new Error("Could not persist pending local storage wipe");
    }
    reloadAfterWalletWork();
  }, [evolu, memoryOnly]);
};

/** The local database's size and row counts while `enabled`, read again after every change. */
export const useEvoluDatabaseInfoState = (opts?: {
  enabled?: boolean;
  onError?: (err: unknown) => void;
}) =>
  useEvoluDatabaseInfoStateOf({
    ...opts,
    readDatabaseBytes: readOpfsDatabaseBytes,
  });

/** Probes the active Evolu relays every 15 s while `enabled` is true. */
export const useEvoluServerProbes = (opts?: {
  enabled?: boolean;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
}): void =>
  useEvoluServerProbesOf({
    ...opts,
    canRunNetworkWork: useDeferredOnlineReady(),
  });
