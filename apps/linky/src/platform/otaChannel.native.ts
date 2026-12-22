import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import Constants from "expo-constants";
import * as Updates from "expo-updates";

export const OTA_CHANNELS = ["production", "nightly"] as const;
export type OtaChannel = (typeof OTA_CHANNELS)[number];

let followedChannel = Updates.channel;
let embeddedChannel: string | null = null;

export const canLoadNightly = (): boolean =>
  isFeatureEnabled("nightlyUpdates") || embeddedChannel === "nightly";

/** Older binaries can restore an override before the installer is known. */
export const restoreOtaChannel = (channel: string | undefined): void => {
  embeddedChannel =
    channel ??
    (Updates.isEmbeddedLaunch
      ? (Constants.expoConfig?.updates?.requestHeaders?.["expo-channel-name"] ??
        null)
      : null);
  if (!Updates.isEnabled || followedChannel !== "nightly" || canLoadNightly())
    return;
  try {
    Updates.setUpdateRequestHeadersOverride(null);
    followedChannel = embeddedChannel;
  } catch {
    // Leave the channel unchanged so checks stay blocked if Expo refused the reset.
    reportAppLog({
      tag: "otaUpdate.failed",
      summary: "Could not restore the built-in update channel",
      payload: { channel: followedChannel },
    });
  }
};

/** The channel the next check asks for: the build's own until the user picks another. */
export const followedOtaChannel = (): string | null => followedChannel;

/**
 * Makes every later check ask for `channel`; expo-updates keeps the choice across launches.
 * The override replaces all request headers, so it carries the build's other ones along.
 */
export const followOtaChannel = (channel: OtaChannel): void => {
  if (channel === "nightly" && !isFeatureEnabled("nightlyUpdates")) return;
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
