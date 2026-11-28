import type { NpubCashServers } from "@linky-fit/linky-core/platform/ports";
import {
  envNpubCashServerUrl,
  envNpubCashUpstreamUrl,
} from "../platform/buildEnv";

// Every identity has a `<npub>@linky.fit` address on Linky's own
// npubcash-server, so hosted info/claim/mint-sync calls go here no matter
// which `lud16` the profile currently publishes.
export const NPUB_CASH_SERVER_BASE_URL =
  envNpubCashServerUrl || "https://npub.linky.fit";

// The same npub is also payable as `<npub>@npub.cash`. Both hosts run the
// v2 API, which hands out paid mint quotes instead of tokens; the wallet
// sweeps each (`npubCashUpstreamQuotes.ts`) and mints what it finds. Null
// when the build sweeps only Linky's server (the local stack).
export const NPUB_CASH_UPSTREAM_BASE_URL: string | null =
  envNpubCashUpstreamUrl === undefined
    ? "https://npub.cash"
    : envNpubCashUpstreamUrl || null;

/** The build's hosts, as `AppConfig.npubCash`. */
export const npubCashServers: NpubCashServers = {
  serverUrl: NPUB_CASH_SERVER_BASE_URL,
  upstreamUrl: NPUB_CASH_UPSTREAM_BASE_URL,
};
