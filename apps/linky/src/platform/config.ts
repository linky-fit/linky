import * as Plat from "@linky-fit/linky-core/platform";
import type { BlossomServer } from "@linky-fit/linky-core/lib/chat";
import { RecommendedRelayLists } from "@linky-fit/linky-core/utils";
import bundledRecommendedRelays from "@linky-fit/linky-site/recommended-relays.json";
import { Schema } from "effect";
import Constants from "expo-constants";
import { Platform } from "react-native";
export const appConfig: Plat.AppConfig = Plat.appConfigFromEnv(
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
    lnurlProxyOrigin: Platform.OS === "web" ? "" : "https://app.linky.fit",
    recommendedRelays: Schema.decodeUnknownSync(RecommendedRelayLists)(
      bundledRecommendedRelays,
    ),
  },
);
export const pushServerUrl = Plat.pushServerUrlFromEnv(
  process.env.EXPO_PUBLIC_PUSH_SERVER_URL,
);
export const appApiOrigin = appConfig.lnurlProxyOrigin ?? "";
const blossomUrl = Plat.blossomServerUrlFromEnv(
  process.env.EXPO_PUBLIC_BLOSSOM_SERVER_URL,
);
export const blossomServer: BlossomServer = {
  url: blossomUrl,
  proxyUrl: () =>
    blossomUrl === Plat.PRIMAL_BLOSSOM_URL
      ? `${appApiOrigin}/api/blossom-upload`
      : null,
};
export const presetMints: ReadonlyArray<string> = Plat.presetMintsFromEnv(
  process.env.EXPO_PUBLIC_MAIN_MINT_URL,
);
export const e2eIdentitySwitchPauseMs =
  process.env.EXPO_PUBLIC_E2E === "1"
    ? Number(process.env.EXPO_PUBLIC_E2E_IDENTITY_SWITCH_PAUSE_MS ?? 0) || 0
    : 0;
