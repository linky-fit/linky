import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import * as Updates from "expo-updates";
import { AppState } from "react-native";

export const otaUpdatesEnabled = (): boolean => Updates.isEnabled;

export const reportOtaFailure = (
  stage: "check" | "download" | "reload",
  error: unknown,
): void =>
  reportAppLog({
    tag: "otaUpdate.failed",
    summary: `Over-the-air update ${stage} failed`,
    payload: {
      stage,
      error: error instanceof Error ? error.message : String(error),
      channel: Updates.channel,
    },
  });

export const fetchOtaUpdate =
  async (): Promise<Updates.UpdateCheckResult | null> => {
    if (!otaUpdatesEnabled()) return null;
    let stage: "check" | "download" = "check";
    try {
      const check = await Updates.checkForUpdateAsync();
      reportAppLog({
        tag: "otaUpdate.checked",
        summary: check.isAvailable
          ? "OTA update available"
          : check.isRollBackToEmbedded
            ? "OTA rollback"
            : "No OTA update",
        links: check.isAvailable ? { otaUpdate: check.manifest.id } : {},
        payload: {
          isAvailable: check.isAvailable,
          isRollBackToEmbedded: check.isRollBackToEmbedded,
          channel: Updates.channel,
          runningUpdateId: Updates.updateId,
        },
      });
      if (!check.isAvailable && !check.isRollBackToEmbedded) return check;
      stage = "download";
      const fetched = await Updates.fetchUpdateAsync();
      if (fetched.isNew || fetched.isRollBackToEmbedded)
        reportAppLog({
          tag: "otaUpdate.downloaded",
          summary: fetched.isNew
            ? "Downloaded OTA update"
            : "Downloaded OTA rollback",
          links: fetched.isNew ? { otaUpdate: fetched.manifest.id } : {},
          payload: {
            isNew: fetched.isNew,
            isRollBackToEmbedded: fetched.isRollBackToEmbedded,
            channel: Updates.channel,
          },
        });
      return check;
    } catch (e) {
      reportOtaFailure(stage, e);
      return null;
    }
  };

export const checkOtaUpdateOnForeground = (): (() => void) => {
  let last = nowSeconds();
  const sub = AppState.addEventListener("change", (s) => {
    if (s !== "active" || nowSeconds() - last < 900) return;
    last = nowSeconds();
    void fetchOtaUpdate();
  });
  return () => sub.remove();
};

export const reloadIntoNewestUpdate = async (
  reloadApp: () => Promise<void>,
): Promise<void> => {
  if (!otaUpdatesEnabled()) return reloadApp();
  try {
    await Updates.reloadAsync();
  } catch (e) {
    reportOtaFailure("reload", e);
    await reloadApp();
  }
};
