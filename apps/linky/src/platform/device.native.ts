import { reportAppLog } from "@linky-fit/linky-core/inspector";
import {
  STANDARD_GRAVITY,
  type SubscribeGravityY,
} from "@linky-fit/linky-core/lib/misc";
import { nowSeconds } from "@linky-fit/linky-core/utils";
import { reloadAppAsync } from "expo";
import Constants from "expo-constants";
import { impactAsync, ImpactFeedbackStyle, selectionAsync } from "expo-haptics";
import { getLocales } from "expo-localization";
import { Accelerometer } from "expo-sensors";
import * as Updates from "expo-updates";
import { AppState, Keyboard, Linking, Platform } from "react-native";
import { useAppActive } from "../chat/openChat";
import type { PasswordManagerSaveResult } from "./device";
export const deviceLanguage = (): string =>
  (getLocales()[0]?.languageTag ?? "").trim();
let shown = "";
export const showAppLanguage = (lang: string): void => void (shown = lang);
export const formattingLanguage = (): string => shown || deviceLanguage();
export const liftHaptic = (): void =>
  void impactAsync(ImpactFeedbackStyle.Medium);
export const selectionHaptic = (): void => void selectionAsync();
export const replyArmHaptic = (): void =>
  void impactAsync(ImpactFeedbackStyle.Light);
export const leaveApp = async (url: string): Promise<void> =>
  void (await Linking.openURL(url));
// iOS reports -1 g on Y while upright; Android and web report +1 g.
const UPRIGHT_SIGN = Platform.OS === "ios" ? -1 : 1;
export const subscribeGravityY: SubscribeGravityY = (listener) => {
  Accelerometer.setUpdateInterval(100);
  const sub = Accelerometer.addListener(({ y }) =>
    listener(UPRIGHT_SIGN * y * STANDARD_GRAVITY),
  );
  return () => sub.remove();
};
export const requestDeviceMotionPermission = (): Promise<boolean> =>
  Promise.resolve(true);
export const supportsDeviceMotion = (): boolean => true;
export const useMotionSensorsAllowed = useAppActive;
export const otaUpdatesEnabled = (): boolean => Updates.isEnabled;
const reportOtaFailure = (
  stage: "check" | "download" | "reload",
  error: unknown,
) =>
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
const reloadIntoNewestUpdate = async (reloadApp: () => Promise<void>) => {
  if (!otaUpdatesEnabled()) return reloadApp();
  try {
    await Updates.reloadAsync();
  } catch (e) {
    reportOtaFailure("reload", e);
    await reloadApp();
  }
};
let nextRestartTakesUpdate = false;
export const takeUpdateOnNextRestart = (): void =>
  void (nextRestartTakesUpdate = true);
// Blur focused inputs a frame ahead so iOS doesn't crash dispatching blur after renderer teardown.
export const restartApp = (): void => {
  Keyboard.dismiss();
  requestAnimationFrame(
    () =>
      void (nextRestartTakesUpdate
        ? reloadIntoNewestUpdate(reloadAppAsync)
        : reloadAppAsync()),
  );
};
export const useScreenUpsideDown = (): boolean => false;
export const saveSeedInPasswordManager = async (
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _args: { displayName: string; password: string },
): Promise<PasswordManagerSaveResult> => "unsupported";
export const runsWhileHidden = false;
export const subscribeWakeups = (wake: () => void): (() => void) => {
  const sub = AppState.addEventListener(
    "change",
    (s) => s === "active" && wake(),
  );
  return () => sub.remove();
};
export const OTA_CHANNELS = ["production", "nightly"] as const;
export type OtaChannel = (typeof OTA_CHANNELS)[number];
let followedChannel = Updates.channel;
export const followedOtaChannel = (): string | null => followedChannel;
export const followOtaChannel = (channel: OtaChannel): void => {
  const from = followedChannel;
  Updates.setUpdateRequestHeadersOverride({
    ...Constants.expoConfig?.updates?.requestHeaders,
    "expo-channel-name": channel,
  });
  followedChannel = channel;
  reportAppLog({
    tag: "otaUpdate.channelChanged",
    summary: `Over-the-air updates follow the ${channel} channel`,
    payload: { from, to: channel },
  });
};
