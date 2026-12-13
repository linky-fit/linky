import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { formatDateTime } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import Constants from "expo-constants";
import * as U from "expo-updates";
import * as React from "react";
import { useCopyText } from "../contacts/helpers";
import { AppScreen } from "../navigation/AppScreen";
import { appCommit } from "../platform/buildInfo.native";
import * as Dev from "../platform/device.native";
import { useTakeOtaUpdate } from "../push/pushPlatform.native";
const h = React.createElement;
const fmtLog = (e: U.UpdatesLogEntry) =>
  [
    new Date(e.timestamp).toISOString(),
    e.level,
    e.code,
    e.updateId ?? "",
    e.message,
  ]
    .filter(Boolean)
    .join(" ");
const readLog = async () =>
  (
    await U.readLogEntriesAsync(86_400_000).catch((): U.UpdatesLogEntry[] => [])
  ).sort((a, b) => b.timestamp - a.timestamp);
export function OtaUpdatesScreen() {
  const { t } = useTranslation();
  return h(
    AppScreen,
    { route: { kind: "advancedOtaUpdates" } },
    Dev.otaUpdatesEnabled()
      ? h(OtaStatus)
      : h(UI.Notice, {
          title: t("otaUpdatesOff"),
          description: t("otaUpdatesOffHint"),
        }),
  );
}
function OtaStatus() {
  const { t, lang } = useTranslation();
  const copy = useCopyText();
  const u = U.useUpdates();
  const [entries, setEntries] = React.useState<readonly U.UpdatesLogEntry[]>(
    [],
  );
  const reloadLog = React.useCallback(() => readLog().then(setEntries), []);
  React.useEffect(() => void reloadLog(), [reloadLog]);
  const [ch, setCh] = React.useState(Dev.followedOtaChannel);
  const [lastCheck, setLastCheck] = React.useState<U.UpdateCheckResult | null>(
    null,
  );
  const take = useTakeOtaUpdate(
    u.isUpdatePending ? u.downloadedUpdate?.updateId : undefined,
  );
  const busy = u.isChecking || u.isDownloading;
  const checkNow = async () => {
    setLastCheck(await Dev.fetchOtaUpdate());
    await reloadLog();
  };
  const err = u.downloadError ?? u.checkError;
  const pct = Math.round((u.downloadProgress ?? 0) * 100);
  const state = u.isChecking
    ? t("otaStateChecking")
    : u.isDownloading
      ? `${t("otaStateDownloading")} ${pct} %`
      : err
        ? `${t("otaStateFailed")}: ${err.message ?? ""}`
        : u.isUpdatePending
          ? t("otaStatePending")
          : u.isUpdateAvailable
            ? t("otaStateAvailable")
            : u.lastCheckForUpdateTimeSinceRestart
              ? t("otaStateUpToDate")
              : undefined;
  const reason = lastCheck && "reason" in lastCheck ? lastCheck.reason : "";
  const serverUrl = Constants.expoConfig?.updates?.url ?? "";
  const log = entries.map(fmtLog);
  const lastAt = u.lastCheckForUpdateTimeSinceRestart;
  const report = JSON.stringify(
    {
      channel: ch,
      buildChannel: U.channel,
      runtimeVersion: U.runtimeVersion,
      updateId: U.updateId,
      isEmbeddedLaunch: U.isEmbeddedLaunch,
      createdAt: U.createdAt?.toISOString(),
      commit: appCommit,
      serverUrl,
      checkAutomatically: U.checkAutomatically,
      isEmergencyLaunch: U.isEmergencyLaunch,
      emergencyLaunchReason: U.emergencyLaunchReason,
      launchDurationMs: U.launchDuration,
      lastCheckAt: lastAt?.toISOString(),
      lastCheck,
      checkError: u.checkError?.message,
      downloadError: u.downloadError?.message,
      availableUpdateId: u.availableUpdate?.updateId,
      downloadedUpdateId: u.downloadedUpdate?.updateId,
      isUpdatePending: u.isUpdatePending,
      log,
    },
    null,
    2,
  );
  const spin = (on: boolean) => (on ? h(UI.Spinner) : null);
  const lr = (title: string, p: Partial<UI.ListRowProps> & { key?: string }) =>
    h(UI.ListRow, { title, ...p });
  const sec = (title: string | undefined, ...c: React.ReactNode[]) =>
    h(UI.Section, { grouped: true, title }, ...c);
  const runDesc = [
    appCommit,
    U.createdAt ? formatDateTime(U.createdAt.getTime(), lang) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const lastVal = lastAt
    ? formatDateTime(lastAt.getTime(), lang)
    : t("otaNotCheckedYet");
  return h(
    UI.Stack,
    { gap: "$xl" },
    U.isEmergencyLaunch &&
      h(UI.Notice, {
        tone: "warning",
        title: t("otaEmergencyLaunch"),
        description: U.emergencyLaunchReason ?? undefined,
      }),
    sec(
      t("otaStatus"),
      lr(t("otaRunning"), {
        value: U.isEmbeddedLaunch
          ? t("otaRunningEmbedded")
          : (U.updateId?.slice(0, 8) ?? ""),
        description: runDesc,
        testID: "ota-running",
        onPress: U.updateId ? () => void copy(U.updateId ?? "") : undefined,
        chevron: false,
      }),
      lr(t("otaRuntimeVersion"), {
        description: U.runtimeVersion ?? "",
        testID: "ota-runtime-version",
        onPress: () => void copy(U.runtimeVersion ?? ""),
        chevron: false,
      }),
      lr(t("otaServer"), { description: serverUrl, testID: "ota-server" }),
      lr(t("otaLastCheck"), {
        value: lastVal,
        description: [state, reason].filter(Boolean).join(" · "),
        testID: "ota-last-check",
      }),
    ),
    sec(
      undefined,
      lr(t("otaCheckNow"), {
        icon: "RefreshCcw",
        testID: "ota-check",
        trailing: spin(busy),
        disabled: busy,
        onPress: () => void checkNow(),
      }),
      u.isUpdatePending &&
        lr(t("otaInstallNow"), {
          icon: "Download",
          testID: "ota-install",
          trailing: spin(take.applying),
          disabled: take.applying,
          onPress: take.take,
        }),
      lr(t("otaCopyReport"), {
        icon: "Copy",
        testID: "ota-copy-report",
        onPress: () => void copy(report),
      }),
    ),
    sec(
      t("otaChannel"),
      ...Dev.OTA_CHANNELS.map((o) =>
        lr(o, {
          key: o,
          selected: ch === o,
          testID: `ota-channel-${o}`,
          onPress: () => {
            Dev.followOtaChannel(o);
            setCh(o);
            void checkNow();
          },
        }),
      ),
    ),
    h(
      UI.Text,
      { variant: "caption", color: "$colorMuted" },
      t("otaChannelHint"),
    ),
    h(
      UI.Section,
      { title: t("otaLog") },
      h(UI.CodeBlock, {
        testID: "ota-log",
        children: log.length > 0 ? log.join("\n") : t("otaLogEmpty"),
      }),
    ),
  );
}
