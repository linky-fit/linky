import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import * as Updates from "expo-updates";
import { AppState } from "react-native";

/** A release build that takes EAS updates; expo-updates is off in every build that loads its bundle from Metro. */
export const otaUpdatesEnabled = (): boolean => Updates.isEnabled;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const reportOtaFailure = (
  stage: "check" | "download" | "reload",
  error: unknown,
): void =>
  reportAppLog({
    tag: "otaUpdate.failed",
    summary: `Over-the-air update ${stage} failed`,
    payload: { stage, error: errorMessage(error), channel: Updates.channel },
  });

/** Asks the update server for a newer update on this build's channel and downloads it; it applies on the next reload. */
export const fetchOtaUpdate = async (): Promise<void> => {
  if (!otaUpdatesEnabled()) return;
  let stage: "check" | "download" = "check";
  try {
    const check = await Updates.checkForUpdateAsync();
    const updateId = check.isAvailable ? check.manifest.id : undefined;
    reportAppLog({
      tag: "otaUpdate.checked",
      summary: check.isAvailable
        ? "A newer over-the-air update is available"
        : check.isRollBackToEmbedded
          ? "The update server rolls back to the embedded bundle"
          : "No newer over-the-air update",
      links: updateId ? { otaUpdate: updateId } : {},
      payload: {
        isAvailable: check.isAvailable,
        isRollBackToEmbedded: check.isRollBackToEmbedded,
        reason: "reason" in check ? check.reason : undefined,
        channel: Updates.channel,
        runningUpdateId: Updates.updateId,
      },
    });
    if (!check.isAvailable && !check.isRollBackToEmbedded) return;
    stage = "download";
    const fetched = await Updates.fetchUpdateAsync();
    const fetchedId = fetched.isNew ? fetched.manifest.id : undefined;
    reportAppLog({
      tag: "otaUpdate.downloaded",
      summary: fetched.isRollBackToEmbedded
        ? "Downloaded a rollback to the embedded bundle"
        : fetched.isNew
          ? "Downloaded an over-the-air update"
          : "The download brought no new update",
      links: fetchedId ? { otaUpdate: fetchedId } : {},
      payload: {
        isNew: fetched.isNew,
        isRollBackToEmbedded: fetched.isRollBackToEmbedded,
        channel: Updates.channel,
      },
    });
  } catch (error) {
    reportOtaFailure(stage, error);
  }
};

const FOREGROUND_CHECK_INTERVAL_SEC = 15 * 60;

/** Checks for an update each time the app comes to the foreground, at most every 15 minutes; launch checks are expo-updates' own. */
export const checkOtaUpdateOnForeground = (): (() => void) => {
  let lastCheckAt = nowSeconds();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    if (nowSeconds() - lastCheckAt < FOREGROUND_CHECK_INTERVAL_SEC) return;
    lastCheckAt = nowSeconds();
    void fetchOtaUpdate();
  });
  return () => subscription.remove();
};

/** Starts the app over from its first module, on the newest downloaded update when this build takes them. */
export const reloadIntoNewestUpdate = async (
  reloadApp: () => Promise<void>,
): Promise<void> => {
  if (!otaUpdatesEnabled()) return reloadApp();
  try {
    await Updates.reloadAsync();
  } catch (error) {
    reportOtaFailure("reload", error);
    await reloadApp();
  }
};
