import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatDateTime } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  Dialog,
  ListRow,
  Notice,
  Pill,
  Section,
  Spinner,
  Stack,
  Text,
} from "@linky-fit/ui";
import Constants from "expo-constants";
import { Redirect } from "expo-router";
import * as Updates from "expo-updates";
import { useState } from "react";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { routePath } from "../navigation/routes";
import { isCancelledShareError, shareFile } from "../platform/fileExport";
import { appCommit, runningChannel } from "../platform/buildInfo.native";
import {
  followOtaChannel,
  followedOtaChannel,
  OTA_CHANNELS,
  type OtaChannel,
} from "../platform/otaChannel.native";
import {
  fetchOtaUpdate,
  otaUpdatesEnabled,
  useOtaUpdates,
} from "../platform/otaUpdate.native";
import { useTakeOtaUpdate } from "../push/useTakeOtaUpdate.native";

const LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const formatLogEntry = (entry: Updates.UpdatesLogEntry): string =>
  [
    new Date(entry.timestamp).toISOString(),
    entry.level,
    entry.code,
    entry.updateId ?? "",
    entry.message,
  ]
    .filter(Boolean)
    .join(" ");

/** expo-updates' own log, newest first; it covers the launch checks the app does not run itself. */
const readUpdatesLog = async (): Promise<Updates.UpdatesLogEntry[]> => {
  const entries = await Updates.readLogEntriesAsync(LOG_MAX_AGE_MS).catch(
    (): Updates.UpdatesLogEntry[] => [],
  );
  return entries.sort((a, b) => b.timestamp - a.timestamp);
};

export function OtaUpdatesScreen() {
  const { t } = useTranslation();
  if (!isFeatureEnabled("otaUpdateSettings"))
    return <Redirect href={routePath({ kind: "advanced" })} />;
  return (
    <AppScreen route={{ kind: "advancedOtaUpdates" }}>
      {otaUpdatesEnabled() ? (
        <OtaUpdatesStatus />
      ) : (
        <Notice
          title={t("otaUpdatesOff")}
          description={t("otaUpdatesOffHint")}
        />
      )}
    </AppScreen>
  );
}

function OtaUpdatesStatus() {
  const { t, lang } = useTranslation();
  const copyText = useCopyText();
  const updates = useOtaUpdates();
  const pushToast = usePushToast();
  const [channel, setChannel] = useState(followedOtaChannel);
  const [confirming, setConfirming] = useState(false);
  const [lastCheck, setLastCheck] = useState<Updates.UpdateCheckResult | null>(
    null,
  );
  const takeUpdate = useTakeOtaUpdate(
    updates.isUpdatePending ? updates.downloadedUpdate : undefined,
  );
  const busy = updates.isChecking || updates.isDownloading;

  const checkNow = async () => {
    setLastCheck(await fetchOtaUpdate());
  };
  const follow = (next: OtaChannel) => {
    followOtaChannel(next);
    setChannel(next);
    void checkNow();
  };

  const stateText = updates.isChecking
    ? t("otaStateChecking")
    : updates.isDownloading
      ? `${t("otaStateDownloading")} ${Math.round((updates.downloadProgress ?? 0) * 100)} %`
      : updates.checkError || updates.downloadError
        ? `${t("otaStateFailed")}: ${(updates.downloadError ?? updates.checkError)?.message ?? ""}`
        : updates.isUpdatePending
          ? t("otaStatePending")
          : updates.isUpdateAvailable
            ? t("otaStateAvailable")
            : updates.lastCheckForUpdateTimeSinceRestart
              ? t("otaStateUpToDate")
              : undefined;
  const running = runningChannel();
  const channelLabel = (name: string | null) =>
    name === "nightly"
      ? "Nightly"
      : name === "production"
        ? "Production"
        : name || t("unknown");
  const version = Constants.expoConfig?.version;
  const runningId = Updates.isEmbeddedLaunch
    ? t("otaRunningEmbedded")
    : (Updates.updateId?.slice(0, 8) ?? "");
  const serverUrl = Constants.expoConfig?.updates?.url ?? "";
  const shareReport = async () => {
    reportAppLog({
      tag: "otaUpdate.shareRequested",
      summary: "Requested the over-the-air update report",
      links: Updates.updateId ? { otaUpdate: Updates.updateId } : {},
      payload: { channel },
    });
    const report = {
      channel,
      runningChannel: running,
      version,
      launchChannel: Updates.channel,
      pendingChannel: takeUpdate.pendingChannel,
      runtimeVersion: Updates.runtimeVersion,
      updateId: Updates.updateId,
      isEmbeddedLaunch: Updates.isEmbeddedLaunch,
      createdAt: Updates.createdAt?.toISOString(),
      commit: appCommit,
      serverUrl,
      checkAutomatically: Updates.checkAutomatically,
      isEmergencyLaunch: Updates.isEmergencyLaunch,
      emergencyLaunchReason: Updates.emergencyLaunchReason,
      launchDurationMs: Updates.launchDuration,
      lastCheckAt: updates.lastCheckForUpdateTimeSinceRestart?.toISOString(),
      lastCheck: lastCheck?.isAvailable
        ? { isAvailable: true, updateId: lastCheck.manifest.id }
        : lastCheck,
      checkError: updates.checkError?.message,
      downloadError: updates.downloadError?.message,
      availableUpdateId: updates.availableUpdate?.updateId,
      downloadedUpdateId: updates.downloadedUpdate?.updateId,
      isUpdatePending: updates.isUpdatePending,
      log: (await readUpdatesLog()).map(formatLogEntry),
    };
    try {
      await shareFile({
        fileName: "linky-ota-report.json",
        type: "application/json",
        title: t("otaShareReport"),
        bytes: JSON.stringify(report, null, 2),
      });
    } catch (error) {
      if (!isCancelledShareError(error)) pushToast(t("shareFailed"));
    }
  };

  return (
    <Stack gap="$xl">
      {Updates.isEmergencyLaunch ? (
        <Notice
          tone="warning"
          title={t("otaEmergencyLaunch")}
          description={Updates.emergencyLaunchReason ?? undefined}
        />
      ) : null}
      <Section grouped title={t("otaRunning")}>
        <ListRow
          title={[t("appTitle"), version].filter(Boolean).join(" ")}
          description={appCommit ? `Commit ${appCommit}` : undefined}
          trailing={
            <Pill
              label={channelLabel(running)}
              tone={running === "nightly" ? "warning" : "accent"}
            />
          }
          testID="ota-running"
          chevron={false}
          onPress={appCommit ? () => void copyText(appCommit) : undefined}
        />
      </Section>
      {isFeatureEnabled("nightlyUpdates") ? (
        <>
          <Stack gap="$sm">
            <Section grouped title={t("otaChannel")}>
              {OTA_CHANNELS.map((option) => (
                <ListRow
                  key={option}
                  title={channelLabel(option)}
                  description={t(
                    option === "nightly"
                      ? "otaNightlyHint"
                      : "otaProductionHint",
                  )}
                  selected={channel === option}
                  disabled={busy || takeUpdate.applying}
                  chevron={false}
                  testID={`ota-channel-${option}`}
                  onPress={() => {
                    if (option === channel) return;
                    if (option === "nightly") setConfirming(true);
                    else follow(option);
                  }}
                />
              ))}
            </Section>
            <Text variant="caption" color="$colorMuted">
              {t("otaChannelHint")}
            </Text>
          </Stack>
          <Dialog
            open={confirming}
            onOpenChange={setConfirming}
            title={t("otaNightlyTitle")}
            description={t("otaNightlyWarning")}
            actions={
              <>
                <Button
                  variant="danger"
                  testID="ota-nightly-confirm"
                  disabled={busy || takeUpdate.applying}
                  onPress={() => {
                    setConfirming(false);
                    follow("nightly");
                  }}
                >
                  {t("otaNightlyConfirm")}
                </Button>
                <Button
                  variant="secondary"
                  testID="ota-nightly-cancel"
                  onPress={() => setConfirming(false)}
                >
                  {t("cancel")}
                </Button>
              </>
            }
          />
        </>
      ) : null}
      <Section grouped>
        <ListRow
          title={t("otaLastCheck")}
          value={
            updates.lastCheckForUpdateTimeSinceRestart
              ? formatDateTime(
                  updates.lastCheckForUpdateTimeSinceRestart.getTime(),
                  lang,
                )
              : t("otaNotCheckedYet")
          }
          description={stateText}
          testID="ota-last-check"
        />
        <ListRow
          icon="RefreshCcw"
          title={t("otaCheckNow")}
          testID="ota-check"
          trailing={busy ? <Spinner /> : null}
          disabled={busy}
          onPress={() => void checkNow()}
        />
        {updates.isUpdatePending ? (
          <ListRow
            icon="Download"
            title={t("otaInstallNow")}
            value={
              takeUpdate.pendingChannel
                ? channelLabel(takeUpdate.pendingChannel)
                : undefined
            }
            testID="ota-install"
            trailing={takeUpdate.applying ? <Spinner /> : null}
            disabled={takeUpdate.applying}
            onPress={takeUpdate.take}
          />
        ) : null}
      </Section>
      <Section grouped title={t("otaDiagnostics")}>
        <ListRow
          title={t("otaUpdateId")}
          value={runningId}
          description={
            Updates.createdAt
              ? formatDateTime(Updates.createdAt.getTime(), lang)
              : undefined
          }
          testID="ota-update-id"
          onPress={
            Updates.updateId
              ? () => void copyText(Updates.updateId ?? "")
              : undefined
          }
          chevron={false}
        />
        <ListRow
          title={t("otaRuntimeVersion")}
          description={Updates.runtimeVersion ?? ""}
          testID="ota-runtime-version"
          onPress={() => void copyText(Updates.runtimeVersion ?? "")}
          chevron={false}
        />
        <ListRow
          title={t("otaServer")}
          description={serverUrl}
          testID="ota-server"
        />
        <ListRow
          icon="Share2"
          title={t("otaShareReport")}
          description={t("otaShareReportHint")}
          testID="ota-share-report"
          onPress={() => void shareReport()}
        />
      </Section>
    </Stack>
  );
}
