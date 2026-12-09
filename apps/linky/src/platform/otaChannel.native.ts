import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import Constants from "expo-constants";
import * as Updates from "expo-updates";

export const OTA_CHANNELS = ["production", "nightly"] as const;
export type OtaChannel = (typeof OTA_CHANNELS)[number];

let followedChannel = Updates.channel;

/** The channel the next check asks for: the build's own until the user picks another. */
export const followedOtaChannel = (): string | null => followedChannel;

/**
 * Makes every later check ask for `channel`; expo-updates keeps the choice across launches.
 * The override replaces all request headers, so it carries the build's other ones along.
 */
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
