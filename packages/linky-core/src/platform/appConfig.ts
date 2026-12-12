import { parseOnchainOperator } from "../lib/onchainOperator";
import { FALLBACK_PRODUCTION_MINT_URL, PRODUCTION_MINTS } from "../utils/mint";
import type { NostrRelayConfig } from "../utils/nostrRelays";
import type { AppConfig, NpubCashServers } from "./ports";

export interface BuildEnv {
  readonly evoluServerUrls?: string | undefined;
  readonly nostrRelays?: string | undefined;
  readonly nostrSearchRelays?: string | undefined;
  readonly allowInsecureLocalhostRelays: boolean;
  readonly mainMintUrl?: string | undefined;
  readonly npubCashServerUrl?: string | undefined;
  readonly npubCashUpstreamUrl?: string | undefined;
  readonly onchainOperatorNpub?: string | undefined;
}

const splitList = (value: string | undefined): string[] =>
  (value ?? "").split(",").map((url) => url.trim());

export const evoluRelayDefaultsFromEnv = (
  value: string | undefined,
): string[] =>
  splitList(value).filter(
    (url) => url.startsWith("ws://") || url.startsWith("wss://"),
  );

export const nostrRelayConfigFromEnv = (
  pinnedRelays: string | undefined,
  allowInsecureLocalhostRelays: boolean,
  searchRelays?: string | undefined,
): NostrRelayConfig => ({
  allowInsecureLocalhostRelays,
  pinnedRelays: splitList(pinnedRelays),
  searchRelays: splitList(searchRelays),
});

export const mainMintUrlFromEnv = (value: string | undefined): string =>
  (value ?? "").trim() || FALLBACK_PRODUCTION_MINT_URL;

export const presetMintsFromEnv = (
  mainMintUrl: string | undefined,
): string[] => {
  const configured = (mainMintUrl ?? "").trim();
  return configured
    ? [configured]
    : [
        FALLBACK_PRODUCTION_MINT_URL,
        "https://testnut.cashu.space",
        ...PRODUCTION_MINTS.slice(1),
      ];
};

export const npubCashServersFromEnv = (
  serverUrl: string | undefined,
  upstreamUrl: string | undefined,
): NpubCashServers => ({
  serverUrl: serverUrl || "https://npub.linky.fit",
  upstreamUrl:
    upstreamUrl === undefined ? "https://npub.cash" : upstreamUrl || null,
});

export const pushServerUrlFromEnv = (value: string | undefined): string =>
  value?.trim() || "https://push.linky.fit";

export const PRIMAL_BLOSSOM_URL = "https://blossom.primal.net";

export const blossomServerUrlFromEnv = (value: string | undefined): string =>
  value?.trim() || PRIMAL_BLOSSOM_URL;

export const appConfigFromEnv = (
  env: BuildEnv,
  shell: Pick<
    AppConfig,
    "isE2e" | "isDev" | "appVersion" | "lnurlProxyOrigin" | "recommendedRelays"
  >,
): AppConfig => ({
  ...shell,
  evoluRelayDefaults: evoluRelayDefaultsFromEnv(env.evoluServerUrls),
  mainMintUrl: mainMintUrlFromEnv(env.mainMintUrl),
  nostrRelays: nostrRelayConfigFromEnv(
    env.nostrRelays,
    env.allowInsecureLocalhostRelays,
    env.nostrSearchRelays,
  ),
  npubCash: npubCashServersFromEnv(
    env.npubCashServerUrl,
    env.npubCashUpstreamUrl,
  ),
  onchainOperator: parseOnchainOperator(env.onchainOperatorNpub),
});
