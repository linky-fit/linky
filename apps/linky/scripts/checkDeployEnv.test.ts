import { describe, expect, it } from "vitest";
import { deployEnvProblems } from "./checkDeployEnv";

const npub = { EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB: "npub1operator" };

describe("deployEnvProblems", () => {
  it.each([{}, { VERCEL_ENV: "preview" }, { VERCEL_ENV: "development" }])(
    "lets a local or preview build through: %o",
    (env) => {
      expect(deployEnvProblems(env)).toEqual([]);
    },
  );

  it.each([
    { VERCEL_ENV: "production" },
    { VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "nightly" },
  ])("requires the operator's npub for %o", (env) => {
    expect(deployEnvProblems(env)).toEqual([
      expect.stringContaining("EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set"),
    ]);
    expect(deployEnvProblems({ ...env, ...npub })).toEqual([]);
  });

  it("refuses localhost relays over plain ws:// in production", () => {
    expect(
      deployEnvProblems({
        VERCEL_ENV: "production",
        ...npub,
        EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS: "1",
      }),
    ).toEqual([
      "EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset for the production deployment",
    ]);
  });
});
