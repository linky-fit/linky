import {
  appConfigFromEnv,
  blossomServerUrlFromEnv,
  presetMintsFromEnv,
  PRIMAL_BLOSSOM_URL,
  pushServerUrlFromEnv,
} from "@linky-fit/linky-core/platform/appConfig";
import type { BlossomServer } from "@linky-fit/linky-core/lib/privateImageUpload";
import type { AppConfig } from "@linky-fit/linky-core/platform/ports";
import { RecommendedRelayLists } from "@linky-fit/linky-core/utils/recommendedRelays";
import bundledRecommendedRelays from "@linky-fit/linky-site/recommended-relays.json";
import { Schema } from "effect";
import Constants from "expo-constants";
import { Platform } from "react-native";

// The app bundle's only module that reads EXPO_PUBLIC_* (sw.ts reads them for the worker); Metro inlines each name at build time, so they stay spelled out.
export const appConfig: AppConfig = appConfigFromEnv(
  {
    evoluServerUrls: process.env.EXPO_PUBLIC_EVOLU_SERVER_URLS,
    nostrRelays: process.env.EXPO_PUBLIC_NOSTR_RELAYS,
    nostrSearchRelays: process.env.EXPO_PUBLIC_NOSTR_SEARCH_RELAYS,
    allowInsecureLocalhostRelays:
      process.env.EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS === "1",
    mainMintUrl: process.env.EXPO_PUBLIC_MAIN_MINT_URL,
    npubCashServerUrl: process.env.EXPO_PUBLIC_NPUB_CASH_SERVER_URL,
    npubCashUpstreamUrl: process.env.EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL,
    onchainOperatorNpub: process.env.EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB,
  },
  {
    isE2e: process.env.EXPO_PUBLIC_E2E === "1",
    isDev: __DEV__,
    appVersion: Constants.expoConfig?.version ?? "0.0.0",
    lnurlProxyOrigin: Platform.OS === "web" ? "" : null,
    recommendedRelays: Schema.decodeUnknownSync(RecommendedRelayLists)(
      bundledRecommendedRelays,
    ),
  },
);

/** The push service the web build registers its Web Push subscription with, as the Vite app's. */
export const pushServerUrl = pushServerUrlFromEnv(
  process.env.EXPO_PUBLIC_PUSH_SERVER_URL,
);

export const appApiOrigin =
  Platform.OS === "web" ? "" : "https://app.linky.fit";

const blossomUrl = blossomServerUrlFromEnv(
  process.env.EXPO_PUBLIC_BLOSSOM_SERVER_URL,
);

/** Where photos and attachments are uploaded; only Primal has Linky's relay for a browser that cannot reach it. */
export const blossomServer: BlossomServer = {
  url: blossomUrl,
  proxyUrl: () =>
    blossomUrl === PRIMAL_BLOSSOM_URL
      ? `${appApiOrigin}/api/blossom-upload`
      : null,
};

/** The mints every wallet lists, as the Vite app derives them from the same variable. */
export const presetMints: ReadonlyArray<string> = presetMintsFromEnv(
  process.env.EXPO_PUBLIC_MAIN_MINT_URL,
);

/** An e2e build's wait on either side of an identity switch's nsec write, so a test can stop the app there. */
export const e2eIdentitySwitchPauseMs =
  process.env.EXPO_PUBLIC_E2E === "1"
    ? Number(process.env.EXPO_PUBLIC_E2E_IDENTITY_SWITCH_PAUSE_MS ?? 0) || 0
    : 0;

export const localTurn = ["localhost", "127.0.0.1"].includes(
  new URL(pushServerUrl).hostname,
);
export const turnHost = localTurn
  ? Platform.OS === "android"
    ? "10.0.2.2"
    : "127.0.0.1"
  : process.env.EXPO_PUBLIC_TURN_HOST || "turn.linky.fit";
