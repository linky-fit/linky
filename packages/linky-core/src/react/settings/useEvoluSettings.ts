import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import * as es from "../../state/session/evoluSettings";
import { usePushToast, useSetStatus, useTranslation } from "../shell";
import * as ls from "../useLinksync";
import { useEvoluServers } from "./evolu";

export const useEvoluErrorType = () =>
  useAtomValue(es.evoluLastErrorAtom)?.type ?? null;
export const useEvoluReloadRequired = () => useEvoluServers().reloadRequired;
export const useEvoluSettings = () => {
  const sv = useEvoluServers();
  const err = useAtomValue(es.evoluLastErrorAtom);
  const info = useAtomValue(es.evoluDatabaseInfoAtom);
  const rot = ls.useShardRotation();
  const [newEvoluServerUrl, setNewEvoluServerUrl] = useAtom(
    es.newEvoluServerUrlAtom,
  );
  const armed = useAtomValue(es.evoluClearArm.valueAtom) !== null;
  const arm = useAtomValue(es.evoluClearArm.commandsAtom);
  const cmds = useAtomValue(es.evoluStorageCommandsAtom);
  const toast = usePushToast();
  const { t } = useTranslation();
  const requestClearDatabase = () => {
    if (armed) {
      arm.disarm();
      return void cmds?.read().wipeEvoluStorage();
    }
    arm.arm(true);
    const noBak = sv.configuredUrls.every(sv.isOffline);
    toast(
      noBak
        ? `${t("evoluNoBackupWarning")} ${t("deleteArmedHint")}`
        : t("deleteArmedHint"),
    );
  };
  return {
    clearDatabaseArmed: armed,
    evoluErrorType: err?.type ?? null,
    evoluHasError: err !== null,
    evoluHistoryCount: info.historyCount,
    evoluServerStatusByUrl: sv.statusByUrl,
    evoluServerUrls: sv.configuredUrls,
    evoluShards: ls.useShardSummaries(),
    evoluSyncOwnerIds: ls.useSyncOwnerIds(),
    evoluTableCounts: info.tableCounts,
    evoluWipeStorageIsBusy: useAtomValue(es.evoluWipeBusyAtom),
    isEvoluServerOffline: sv.isOffline,
    isEvoluServerRecommended: sv.isRecommended,
    newEvoluServerUrl,
    requestClearDatabase,
    requestRotateShard: rot.rotate,
    rotatingShardScope: rot.busyScope,
    saveEvoluServerUrls: sv.setServerUrls,
    setEvoluServerOffline: sv.setServerOffline,
    setNewEvoluServerUrl,
    setStatus: useSetStatus(),
    syncOwnerId: ls.useAppOwnerId(),
  };
};
export const useEvoluStatusSummary = () => {
  const {
    activeUrls: act,
    configuredUrls,
    statusByUrl: st,
  } = useEvoluServers();
  const hasErr = useAtomValue(es.evoluLastErrorAtom) !== null;
  const ok = Boolean(ls.useAppOwnerId()) && !hasErr && act.length > 0;
  const cnt = act.filter((u) => st[u] === "connected").length;
  const status: "checking" | "connected" | "disconnected" = !ok
    ? "disconnected"
    : cnt > 0
      ? "connected"
      : act.some((u) => (st[u] ?? "checking") === "checking")
        ? "checking"
        : "disconnected";
  return {
    evoluConnectedServerCount: cnt,
    evoluOverallStatus: status,
    evoluServerUrls: configuredUrls,
  };
};
