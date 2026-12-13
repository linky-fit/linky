import { describe, expect, it } from "vitest";
import { deployedEndpoints, deployEnvProblems } from "./checkDeployEnv";

const npub = {
  EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB:
    "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8",
};

describe("deployEnvProblems", () => {
  it.each([
    [
      "production",
      { EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS: "1" },
      "EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset for production",
    ],
    [
      "preview",
      { EXPO_PUBLIC_E2E: "1" },
      "EXPO_PUBLIC_E2E must be unset on a hosted build",
    ],
  ])("rejects forbidden flag on %s", (target, extra, expected) => {
    expect(
      deployEnvProblems({ VERCEL_TARGET_ENV: target, ...npub, ...extra }),
    ).toEqual([expected]);
  });
});

it("logs only endpoint origins without credentials, paths or queries", () => {
  const lines = deployedEndpoints({
    EXPO_PUBLIC_NOSTR_RELAYS:
      "wss://user:pass@relay.example/path?token=secret1, not a url",
    EXPO_PUBLIC_EVOLU_SERVER_URLS: "wss://evolu.example/?key=secret2",
    EXPO_PUBLIC_MAIN_MINT_URL: "https://mint.example/Bitcoin?auth=secret3",
    EXPO_PUBLIC_NPUB_CASH_SERVER_URL: "secret4",
    EXPO_PUBLIC_PUSH_SERVER_URL: "https://push.example/v1#secret5",
  });
  expect(lines.join("\n")).not.toMatch(/secret|user|pass|token|Bitcoin/);
  expect(lines).toEqual(
    expect.arrayContaining([
      "Nostr relays: wss://relay.example, not a URL, not shown",
      "Evolu servers: wss://evolu.example",
      "Main mint: https://mint.example",
      "npub.cash server: not a URL, not shown",
      "Push server: https://push.example",
    ]),
  );
});
