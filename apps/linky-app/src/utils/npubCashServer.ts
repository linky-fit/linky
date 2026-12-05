import type { NpubCashServers } from "@linky-fit/linky-core/platform/ports";
import { npubCashServersFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import {
  envNpubCashServerUrl,
  envNpubCashUpstreamUrl,
} from "../platform/buildEnv";

/** The build's hosts, as `AppConfig.npubCash`. */
export const npubCashServers: NpubCashServers = npubCashServersFromEnv(
  envNpubCashServerUrl,
  envNpubCashUpstreamUrl,
);

// Hosted info/claim/mint-sync calls go to Linky's server whichever `lud16` the profile publishes.
export const NPUB_CASH_SERVER_BASE_URL = npubCashServers.serverUrl;

// Both hosts run the v2 API, which hands out paid mint quotes the wallet
// sweeps (`npubCashUpstreamQuotes.ts`); null sweeps only Linky's server.
export const NPUB_CASH_UPSTREAM_BASE_URL = npubCashServers.upstreamUrl;
