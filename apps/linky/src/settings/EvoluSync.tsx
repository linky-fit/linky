import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { writePendingEvoluWipe } from "@linky-fit/linky-core/lib/evoluWipe";
import * as Evolu from "@linky-fit/linky-core/react/settings/evolu";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import * as ES from "@linky-fit/linky-core/state/session/evoluSettings";
import { useMedia } from "@linky-fit/ui";
import { useCallback, useEffect } from "react";
import { useCurrentRoute } from "../navigation/navigate";
import { routes, type DestinationKind } from "../navigation/routes";
import { requestPersistentStorage } from "../platform/storagePersistence";
import { useNetworkReady } from "../shell/useNetworkReady";

const EVOLU_PAGES = new Set<DestinationKind>([
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
  "evoluCurrentData",
  "evoluHistoryData",
]);
const PROBE_PAGES = new Set<DestinationKind>([
  "settings",
  "advanced",
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
]);

export function EvoluSync() {
  const { t } = useTranslation();
  const toast = usePushToast();
  const { kv, lifecycle } = useAtomValue(platformAtom);
  const { evolu, memoryOnly } = Evolu.useOpenedEvolu();
  const kind = useCurrentRoute()?.kind;
  const { wide } = useMedia();
  const net = useNetworkReady();
  const err = Evolu.useEvoluLastError({ logToConsole: true });
  const [busy, setBusy] = useAtom(ES.evoluWipeBusyAtom);
  const probe =
    kind !== undefined &&
    (PROBE_PAGES.has(kind) || (wide && routes[kind].section === "settings"));
  Evolu.useEvoluServerProbes({ enabled: probe, canRunNetworkWork: net.ready });
  Evolu.useEvoluDatabaseInfoState({
    enabled: kind !== undefined && EVOLU_PAGES.has(kind),
  });
  useEffect(() => requestPersistentStorage(), []);
  const wipeEvoluStorage = useCallback(async () => {
    if (err?.type === "ProtocolQuotaError")
      return toast(t("evoluQuotaRecoveryHint"));
    if (busy) return;
    setBusy(true);
    if (memoryOnly || writePendingEvoluWipe(kv, evolu.appOwner.id))
      return lifecycle.reload();
    setBusy(false);
    toast(t("evoluWipeStorageFailed"));
  }, [evolu, kv, err, lifecycle, memoryOnly, toast, setBusy, t, busy]);
  useProvideOwnerCommands(ES.evoluStorageCommandsAtom, { wipeEvoluStorage });
  return null;
}
