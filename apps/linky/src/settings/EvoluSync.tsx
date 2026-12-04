import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { writePendingEvoluWipe } from "@linky-fit/linky-core/lib/evoluWipe";
import {
  useEvoluDatabaseInfoState,
  useEvoluLastError,
  useEvoluServerProbes,
  useOpenedEvolu,
} from "@linky-fit/linky-core/react/settings/evolu";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  evoluStorageCommandsAtom,
  evoluWipeBusyAtom,
} from "@linky-fit/linky-core/state/session/evoluSettings";
import { useMedia } from "@linky-fit/ui";
import { useCallback, useEffect } from "react";
import { useCurrentRoute } from "../navigation/navigate";
import { routes, type DestinationKind } from "../navigation/routes";
import { requestPersistentStorage } from "../platform/storagePersistence";
import { useNetworkReady } from "../shell/useNetworkReady";

const EVOLU_PAGES: ReadonlySet<DestinationKind> = new Set([
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
  "evoluCurrentData",
  "evoluHistoryData",
]);

const EVOLU_PROBE_PAGES: ReadonlySet<DestinationKind> = new Set([
  "settings",
  "advanced",
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
]);

/**
 * Evolu's error watch, the relay probes while a settings page shows them, the
 * database's counts for the Evolu pages, and the user's clearing of local
 * data, which the next start carries out before it opens the database.
 * Mounted once by the shell.
 */
export function EvoluSync() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { kv, lifecycle } = useAtomValue(platformAtom);
  const { evolu, memoryOnly } = useOpenedEvolu();
  const kind = useCurrentRoute()?.kind;
  const { wide } = useMedia();
  const network = useNetworkReady();
  const lastError = useEvoluLastError({ logToConsole: true });
  const [wipeBusy, setWipeBusy] = useAtom(evoluWipeBusyAtom);
  useEvoluServerProbes({
    enabled:
      kind !== undefined &&
      (EVOLU_PROBE_PAGES.has(kind) ||
        (wide && routes[kind].section === "settings")),
    canRunNetworkWork: network.ready,
  });
  useEvoluDatabaseInfoState({
    enabled: kind !== undefined && EVOLU_PAGES.has(kind),
  });
  useEffect(() => requestPersistentStorage(), []);

  const wipeEvoluStorage = useCallback(async () => {
    if (lastError?.type === "ProtocolQuotaError") {
      pushToast(t("evoluQuotaRecoveryHint"));
      return;
    }
    if (wipeBusy) return;
    setWipeBusy(true);
    // A temporary session keeps nothing on the device: its restart alone clears it.
    if (memoryOnly || writePendingEvoluWipe(kv, evolu.appOwner.id)) {
      // The restart waits for running wallet work and starts no new one.
      lifecycle.reload();
      return;
    }
    setWipeBusy(false);
    pushToast(t("evoluWipeStorageFailed"));
  }, [
    evolu,
    kv,
    lastError,
    lifecycle,
    memoryOnly,
    pushToast,
    setWipeBusy,
    t,
    wipeBusy,
  ]);
  useProvideOwnerCommands(evoluStorageCommandsAtom, { wipeEvoluStorage });
  return null;
}
