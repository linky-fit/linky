import { describe, expect, it } from "vitest";
import { FALLBACK_PRODUCTION_MINT_URL } from "../utils/mint";
import { appConfigFromEnv } from "./appConfig";

const shell = {
  isE2e: false,
  isDev: false,
  appVersion: "test",
  lnurlProxyOrigin: null,
  recommendedRelays: { nostr: [], evolu: [] },
} as const;

describe("appConfigFromEnv", () => {
  it("falls back to the production services without env", () => {
    const config = appConfigFromEnv(
      { allowInsecureLocalhostRelays: false },
      shell,
    );

    expect(config).toMatchObject({
      evoluRelayDefaults: [],
      mainMintUrl: FALLBACK_PRODUCTION_MINT_URL,
      nostrRelays: { allowInsecureLocalhostRelays: false, pinnedRelays: [""] },
      npubCash: {
        serverUrl: "https://npub.linky.fit",
        upstreamUrl: "https://npub.cash",
      },
      onchainOperator: null,
    });
  });

  it("reads the local stack's env, where an empty upstream sweeps only Linky's server", () => {
    const config = appConfigFromEnv(
      {
        evoluServerUrls: "ws://localhost:4000, https://not-a-relay",
        nostrRelays: "ws://localhost:4001",
        allowInsecureLocalhostRelays: true,
        mainMintUrl: " http://localhost:3338 ",
        npubCashServerUrl: "http://localhost:3005",
        npubCashUpstreamUrl: "",
      },
      shell,
    );

    expect(config).toMatchObject({
      evoluRelayDefaults: ["ws://localhost:4000"],
      mainMintUrl: "http://localhost:3338",
      nostrRelays: {
        allowInsecureLocalhostRelays: true,
        pinnedRelays: ["ws://localhost:4001"],
      },
      npubCash: { serverUrl: "http://localhost:3005", upstreamUrl: null },
    });
  });
});
