import { describe, expect, it } from "vitest";
import { deployEnvProblems, hostedDeployEnvProblems } from "./checkDeployEnv";

const npub = { EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB: "npub1operator" };

describe("deployEnvProblems", () => {
  it.each(["production", "nightly"])(
    "lets a %s build with the operator's npub through",
    (target) => {
      expect(deployEnvProblems({ VERCEL_TARGET_ENV: target, ...npub })).toEqual(
        [],
      );
    },
  );

  it.each(["production", "nightly"])(
    "requires the operator's npub for %s",
    (target) => {
      expect(deployEnvProblems({ VERCEL_TARGET_ENV: target })).toEqual([
        `EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set for ${target}`,
      ]);
    },
  );

  it.each(["production", "nightly"])(
    "refuses localhost relays over plain ws:// for %s",
    (target) => {
      expect(
        deployEnvProblems({
          VERCEL_TARGET_ENV: target,
          ...npub,
          EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS: "1",
        }),
      ).toEqual([
        `EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset for ${target}`,
      ]);
    },
  );

  it("lets a preview through without the operator's npub", () => {
    expect(deployEnvProblems({ VERCEL_TARGET_ENV: "preview" })).toEqual([]);
  });

  it.each(["production", "nightly", "preview"])(
    "refuses the test hooks on %s",
    (target) => {
      expect(
        deployEnvProblems({
          VERCEL_TARGET_ENV: target,
          ...npub,
          EXPO_PUBLIC_E2E: "1",
        }),
      ).toEqual(["EXPO_PUBLIC_E2E must be unset on a hosted build"]);
    },
  );

  it.each([
    [{ VERCEL: "1" }, "VERCEL_TARGET_ENV is not set"],
    [{ VERCEL: "1", VERCEL_ENV: "preview" }, "VERCEL_TARGET_ENV is not set"],
    [{ VERCEL_ENV: "production", ...npub }, "VERCEL_TARGET_ENV is not set"],
    [{ VERCEL_TARGET_ENV: "staging" }, "VERCEL_TARGET_ENV staging is none of"],
    [
      { VERCEL_TARGET_ENV: "development" },
      "VERCEL_TARGET_ENV development is none of",
    ],
  ])("fails when it cannot tell the target: %o", (env, problem) => {
    expect(deployEnvProblems(env)).toEqual([expect.stringContaining(problem)]);
  });

  it("names the test hooks too when the target is missing", () => {
    expect(deployEnvProblems({ EXPO_PUBLIC_E2E: "1" })).toEqual([
      "EXPO_PUBLIC_E2E must be unset on a hosted build",
      expect.stringContaining("VERCEL_TARGET_ENV is not set"),
    ]);
  });
});

describe("hostedDeployEnvProblems, which a plain build runs", () => {
  it.each([{}, { EXPO_PUBLIC_E2E: "1" }, { VERCEL_TARGET_ENV: "production" }])(
    "checks nothing without VERCEL, as for a local or e2e build: %o",
    (env) => {
      expect(hostedDeployEnvProblems(env)).toEqual([]);
    },
  );

  it("fails a hosted build that names no target", () => {
    expect(hostedDeployEnvProblems({ VERCEL: "1" })).toEqual([
      expect.stringContaining("VERCEL_TARGET_ENV is not set"),
    ]);
  });

  it("checks a hosted build with a target as build:deploy does", () => {
    expect(
      hostedDeployEnvProblems({ VERCEL: "1", VERCEL_TARGET_ENV: "production" }),
    ).toEqual(["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set for production"]);
    expect(
      hostedDeployEnvProblems({ VERCEL: "1", VERCEL_TARGET_ENV: "preview" }),
    ).toEqual([]);
  });

  it("refuses the test hooks on a hosted build", () => {
    expect(
      hostedDeployEnvProblems({
        VERCEL: "1",
        VERCEL_TARGET_ENV: "preview",
        EXPO_PUBLIC_E2E: "1",
      }),
    ).toEqual(["EXPO_PUBLIC_E2E must be unset on a hosted build"]);
  });
});

it("guards the build Vercel runs, and the plain build where Vercel runs it", async () => {
  const vercel = await import("../vercel.json");
  const manifest = await import("../package.json");
  expect(vercel.buildCommand).toBe("bun run build:deploy");
  expect(manifest.scripts["build:deploy"]).toMatch(
    /scripts\/checkDeployEnv\.ts && bun run build$/,
  );
  expect(manifest.scripts.build).toMatch(
    /^bun .*scripts\/checkDeployEnv\.ts --if-hosted && expo export/,
  );
});
