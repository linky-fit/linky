import { describe, expect, it } from "vitest";
import { deployedEndpoints, deployEnvProblems } from "./checkDeployEnv";

const OPERATOR =
  "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const npub = { EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB: OPERATOR };

describe("deployEnvProblems", () => {
  it("lets a production build with the operator's npub through", () => {
    expect(
      deployEnvProblems({ VERCEL_TARGET_ENV: "production", ...npub }),
    ).toEqual([]);
  });

  it("refuses localhost relays over plain ws:// in production", () => {
    expect(
      deployEnvProblems({
        VERCEL_TARGET_ENV: "production",
        ...npub,
        EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS: "1",
      }),
    ).toEqual([
      "EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset for production",
    ]);
  });

  it("refuses the test hooks on a hosted build", () => {
    expect(
      deployEnvProblems({
        VERCEL_TARGET_ENV: "preview",
        ...npub,
        EXPO_PUBLIC_E2E: "1",
      }),
    ).toEqual(["EXPO_PUBLIC_E2E must be unset on a hosted build"]);
  });
});

it("logs only the origin of each endpoint, so no credential, path or query reaches the build log", () => {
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
