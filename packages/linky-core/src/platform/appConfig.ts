import { parseOnchainOperator } from "../lib/onchainOperator";
import { FALLBACK_PRODUCTION_MINT_URL, PRODUCTION_MINTS } from "../utils/mint";
import type { NostrRelayConfig } from "../utils/nostrRelays";
import type { AppConfig, NpubCashServers } from "./ports";

/** The build-time variables an app reads, as its bundler hands them over. */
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

/** The mints every wallet lists: the build's own mint when it sets one, else the production mints and testnut. */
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

/**
 * Every identity has a `<npub>@linky.fit` address on Linky's own
 * npubcash-server; the same npub is payable at npub.cash too, unless the build
 * sets the upstream empty (the local stack).
 */
export const npubCashServersFromEnv = (
  serverUrl: string | undefined,
  upstreamUrl: string | undefined,
): NpubCashServers => ({
  serverUrl: serverUrl || "https://npub.linky.fit",
  upstreamUrl:
    upstreamUrl === undefined ? "https://npub.cash" : upstreamUrl || null,
});

/** The push service the web build registers its Web Push subscription with. */
export const pushServerUrlFromEnv = (value: string | undefined): string =>
  value?.trim() || "https://push.linky.fit";

export const PRIMAL_BLOSSOM_URL = "https://blossom.primal.net";

/** Where photos and attachments are uploaded. */
export const blossomServerUrlFromEnv = (value: string | undefined): string =>
  value?.trim() || PRIMAL_BLOSSOM_URL;

/** The build's settings from its env; the rest comes from the app shell. */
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
