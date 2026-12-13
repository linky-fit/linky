import { formatDateTime } from "@linky-fit/linky-core/utils/formatting";
import Constants from "expo-constants";
import * as U from "expo-updates";
import { useCallback, useEffect, useState } from "react";
import { useCopyText } from "../contacts/clipboard";
import { appCommit } from "../platform/buildInfo.native";
import * as OtaCh from "../platform/otaChannel.native";
import * as OtaUp from "../platform/otaUpdate.native";
import { useTakeOtaUpdate } from "../push/useTakeOtaUpdate.native";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import * as UI from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";

const { CodeBlock, ListRow, Notice, Section, Spinner, Stack, Text } = UI;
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
  return (
    <AppScreen route={{ kind: "advancedOtaUpdates" }}>
      {OtaUp.otaUpdatesEnabled() ? (
        <OtaStatus />
      ) : (
        <Notice
          title={t("otaUpdatesOff")}
          description={t("otaUpdatesOffHint")}
        />
      )}
    </AppScreen>
  );
}

function OtaStatus() {
  const { t, lang } = useTranslation();
  const copy = useCopyText();
  const u = U.useUpdates();
  const [entries, setEntries] = useState<readonly U.UpdatesLogEntry[]>([]);
  const reloadLog = useCallback(() => readLog().then(setEntries), []);
  useEffect(() => void reloadLog(), [reloadLog]);
  const [ch, setCh] = useState(OtaCh.followedOtaChannel);
  const [lastCheck, setLastCheck] = useState<U.UpdateCheckResult | null>(null);
  const take = useTakeOtaUpdate(
    u.isUpdatePending ? u.downloadedUpdate?.updateId : undefined,
  );
  const busy = u.isChecking || u.isDownloading;
  const checkNow = async () => {
    setLastCheck(await OtaUp.fetchOtaUpdate());
    await reloadLog();
  };
  const err = u.downloadError ?? u.checkError;
  const state = u.isChecking
    ? t("otaStateChecking")
    : u.isDownloading
      ? `${t("otaStateDownloading")} ${Math.round((u.downloadProgress ?? 0) * 100)} %`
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
      lastCheckAt: u.lastCheckForUpdateTimeSinceRestart?.toISOString(),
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
  const runVal = U.isEmbeddedLaunch
    ? t("otaRunningEmbedded")
    : (U.updateId?.slice(0, 8) ?? "");
  const runDesc = [
    appCommit,
    U.createdAt ? formatDateTime(U.createdAt.getTime(), lang) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const checkedAt = u.lastCheckForUpdateTimeSinceRestart
    ? formatDateTime(u.lastCheckForUpdateTimeSinceRestart.getTime(), lang)
    : t("otaNotCheckedYet");
  const lastDesc = [state, reason].filter(Boolean).join(" · ");
  const cpId = U.updateId ? () => void copy(U.updateId ?? "") : undefined;
  const cpRv = () => void copy(U.runtimeVersion ?? "");
  const spin = (on: boolean) => (on ? <Spinner /> : null);
  const follow = (o: OtaCh.OtaChannel) => {
    OtaCh.followOtaChannel(o);
    setCh(o);
    void checkNow();
  };
  return (
    <Stack gap="$xl">
      {U.isEmergencyLaunch ? (
        <Notice
          tone="warning"
          title={t("otaEmergencyLaunch")}
          description={U.emergencyLaunchReason ?? undefined}
        />
      ) : null}
      <Section grouped title={t("otaStatus")}>
        <ListRow
          title={t("otaRunning")}
          value={runVal}
          description={runDesc}
          testID="ota-running"
          onPress={cpId}
          chevron={false}
        />
        <ListRow
          title={t("otaRuntimeVersion")}
          description={U.runtimeVersion ?? ""}
          testID="ota-runtime-version"
          onPress={cpRv}
          chevron={false}
        />
        <ListRow
          title={t("otaServer")}
          description={serverUrl}
          testID="ota-server"
        />
        <ListRow
          title={t("otaLastCheck")}
          value={checkedAt}
          description={lastDesc}
          testID="ota-last-check"
        />
      </Section>
      <Section grouped>
        <ListRow
          icon="RefreshCcw"
          title={t("otaCheckNow")}
          testID="ota-check"
          trailing={spin(busy)}
          disabled={busy}
          onPress={() => void checkNow()}
        />
        {u.isUpdatePending ? (
          <ListRow
            icon="Download"
            title={t("otaInstallNow")}
            testID="ota-install"
            trailing={spin(take.applying)}
            disabled={take.applying}
            onPress={take.take}
          />
        ) : null}
        <ListRow
          icon="Copy"
          title={t("otaCopyReport")}
          testID="ota-copy-report"
          onPress={() => void copy(report)}
        />
      </Section>
      <Section grouped title={t("otaChannel")}>
        {OtaCh.OTA_CHANNELS.map((o) => (
          <ListRow
            key={o}
            title={o}
            selected={ch === o}
            testID={`ota-channel-${o}`}
            onPress={() => follow(o)}
          />
        ))}
      </Section>
      <Text variant="caption" color="$colorMuted">
        {t("otaChannelHint")}
      </Text>
      <Section title={t("otaLog")}>
        <CodeBlock testID="ota-log">
          {log.length > 0 ? log.join("\n") : t("otaLogEmpty")}
        </CodeBlock>
      </Section>
    </Stack>
  );
}
