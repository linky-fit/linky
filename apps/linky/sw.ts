import { parseOnchainOperator } from "@linky-fit/linky-core/lib/onchainOperator";
import { nostrRelayConfigFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import {
  loadRecommendedRelays,
  RecommendedRelayLists,
} from "@linky-fit/linky-core/utils/recommendedRelays";
import bundledRecommendedRelays from "@linky-fit/linky-site/recommended-relays.json";
import { Schema } from "effect";
import { localStorageKv } from "./src/platform/browserStorage.web";
import { configureServiceWorker } from "./src/platform/sw.web";

declare const self: ServiceWorkerGlobalScope;

// The Expo web build's service worker, bundled by scripts/buildServiceWorker.ts with the same EXPO_PUBLIC_* values as the app.
const allowInsecureLocalhostRelays =
  process.env.EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS === "1";
const relays = makeNostrRelays(
  nostrRelayConfigFromEnv(
    process.env.EXPO_PUBLIC_NOSTR_RELAYS,
    allowInsecureLocalhostRelays,
    process.env.EXPO_PUBLIC_NOSTR_SEARCH_RELAYS,
  ),
);
const recommended = Schema.decodeUnknownSync(RecommendedRelayLists)(
  bundledRecommendedRelays,
);

configureServiceWorker({
  precacheManifest: self.__WB_MANIFEST || [],
  readRelays: () =>
    relays.recommendedNostrRelays(
      loadRecommendedRelays(localStorageKv, recommended),
    ),
  allowInsecureLocalhostRelays,
  onchainOperator: parseOnchainOperator(
    process.env.EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB,
  ),
  openInRunningAppByMessage: true,
  onlyOwnIdentity: true,
  reportPushOutcomes: true,
});
