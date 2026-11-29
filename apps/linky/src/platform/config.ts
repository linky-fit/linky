import {
  appConfigFromEnv,
  presetMintsFromEnv,
} from "@linky-fit/linky-core/platform/appConfig";
import type { AppConfig } from "@linky-fit/linky-core/platform/ports";
import { RecommendedRelayLists } from "@linky-fit/linky-core/utils/recommendedRelays";
import bundledRecommendedRelays from "@linky-fit/linky-site/recommended-relays.json";
import { Schema } from "effect";
import Constants from "expo-constants";
import { Platform } from "react-native";

// The only module that reads EXPO_PUBLIC_*; Metro inlines each name at build time, so they stay spelled out.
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
    // The web build is served next to the proxy; the phone apps reach Linky's.
    lnurlProxyOrigin: Platform.OS === "web" ? "" : "https://app.linky.fit",
    recommendedRelays: Schema.decodeUnknownSync(RecommendedRelayLists)(
      bundledRecommendedRelays,
    ),
  },
);

/** The mints every wallet lists, as the Vite app derives them from the same variable. */
export const presetMints: ReadonlyArray<string> = presetMintsFromEnv(
  process.env.EXPO_PUBLIC_MAIN_MINT_URL,
);
