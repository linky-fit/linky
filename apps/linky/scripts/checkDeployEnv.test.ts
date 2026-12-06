import { describe, expect, it } from "vitest";
import {
  deployedEndpoints,
  deployEnvProblems,
  hostedDeployEnvProblems,
} from "./checkDeployEnv";

const OPERATOR =
  "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const npub = { EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB: OPERATOR };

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

  it.each(["production", "nightly"])(
    "refuses an operator npub the app would read as missing for %s",
    (target) => {
      for (const malformed of ["x", `${OPERATOR.slice(0, -1)}q`, "nsec1abc"])
        expect(
          deployEnvProblems({
            VERCEL_TARGET_ENV: target,
            EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB: malformed,
          }),
        ).toEqual([
          `EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not a valid npub for ${target}`,
        ]);
    },
  );

  it.each([
    ["EXPO_PUBLIC_NOSTR_RELAYS", "VITE_NOSTR_RELAYS"],
    ["EXPO_PUBLIC_NOSTR_SEARCH_RELAYS", "VITE_NOSTR_SEARCH_RELAYS"],
    ["EXPO_PUBLIC_EVOLU_SERVER_URLS", "VITE_EVOLU_SERVER_URLS"],
    ["EXPO_PUBLIC_MAIN_MINT_URL", "VITE_MAIN_MINT_URL"],
    ["EXPO_PUBLIC_PUSH_SERVER_URL", "VITE_PUSH_SERVER_URL"],
    ["EXPO_PUBLIC_BLOSSOM_SERVER_URL", "VITE_BLOSSOM_SERVER_URL"],
    ["EXPO_PUBLIC_NPUB_CASH_SERVER_URL", "VITE_NPUB_CASH_SERVER_URL"],
    ["EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL", "VITE_NPUB_CASH_UPSTREAM_URL"],
  ])(
    "fails production and nightly when %s misses or differs from %s",
    (name, viteName) => {
      for (const target of ["production", "nightly"]) {
        const env = {
          VERCEL_TARGET_ENV: target,
          ...npub,
          [viteName]: "wss://a.example",
        };
        const problem = `${name} must equal ${viteName} for ${target}`;
        expect(deployEnvProblems(env)).toEqual([problem]);
        expect(
          deployEnvProblems({ ...env, [name]: "wss://b.example" }),
        ).toEqual([problem]);
        expect(
          deployEnvProblems({ ...env, [name]: "wss://a.example" }),
        ).toEqual([]);
      }
      expect(
        deployEnvProblems({
          VERCEL_TARGET_ENV: "preview",
          [viteName]: "wss://a.example",
        }),
      ).toEqual([]);
    },
  );

  it("compares a twin as the app parses it, so spacing in a list is no difference", () => {
    expect(
      deployEnvProblems({
        VERCEL_TARGET_ENV: "production",
        ...npub,
        VITE_NOSTR_RELAYS: "wss://a.example,wss://b.example",
        EXPO_PUBLIC_NOSTR_RELAYS: " wss://a.example, wss://b.example ",
        VITE_EVOLU_SERVER_URLS: "wss://evolu.example",
        EXPO_PUBLIC_EVOLU_SERVER_URLS: "wss://evolu.example ",
        VITE_ONCHAIN_OPERATOR_NPUB: OPERATOR,
        EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB: ` ${OPERATOR.toUpperCase()} `,
      }),
    ).toEqual([]);
    expect(
      deployEnvProblems({
        VERCEL_TARGET_ENV: "production",
        ...npub,
        VITE_NOSTR_RELAYS: "wss://a.example,wss://b.example",
        EXPO_PUBLIC_NOSTR_RELAYS: "wss://b.example,wss://a.example",
      }),
    ).toEqual([
      "EXPO_PUBLIC_NOSTR_RELAYS must equal VITE_NOSTR_RELAYS for production",
    ]);
  });

  it("requires the twin itself even when both would leave the app on its default", () => {
    expect(
      deployEnvProblems({
        VERCEL_TARGET_ENV: "nightly",
        ...npub,
        VITE_PUSH_SERVER_URL: "",
      }),
    ).toEqual([
      "EXPO_PUBLIC_PUSH_SERVER_URL must equal VITE_PUSH_SERVER_URL for nightly",
    ]);
  });

  it("fails when the operator npub misses its VITE_ twin, also when that twin is the same key", () => {
    expect(
      deployEnvProblems({
        VERCEL_TARGET_ENV: "production",
        VITE_ONCHAIN_OPERATOR_NPUB: OPERATOR,
      }),
    ).toEqual([
      "EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set for production",
      "EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB must equal VITE_ONCHAIN_OPERATOR_NPUB for production",
    ]);
  });

  it("takes the push server the Vite releases took: VITE_PUSH_SERVER_URL, else VITE_NOTIFICATION_SERVER_URL", () => {
    const problem =
      "EXPO_PUBLIC_PUSH_SERVER_URL must equal VITE_NOTIFICATION_SERVER_URL for nightly";
    const old = {
      VERCEL_TARGET_ENV: "nightly",
      ...npub,
      VITE_NOTIFICATION_SERVER_URL: "https://old-push.example",
    };
    expect(deployEnvProblems(old)).toEqual([problem]);
    expect(
      deployEnvProblems({
        ...old,
        EXPO_PUBLIC_PUSH_SERVER_URL: "https://push.linky.fit",
      }),
    ).toEqual([problem]);
    expect(
      deployEnvProblems({
        ...old,
        EXPO_PUBLIC_PUSH_SERVER_URL: "https://old-push.example",
      }),
    ).toEqual([]);
    expect(
      deployEnvProblems({
        ...old,
        VITE_PUSH_SERVER_URL: "https://push.example",
        EXPO_PUBLIC_PUSH_SERVER_URL: "https://push.example",
      }),
    ).toEqual([]);
  });

  it("keeps an empty npub.cash upstream, which turns the upstream off, only when the twin is empty too", () => {
    const env = {
      VERCEL_TARGET_ENV: "production",
      ...npub,
      VITE_NPUB_CASH_UPSTREAM_URL: "",
    };
    expect(deployEnvProblems(env)).toEqual([
      "EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL must equal VITE_NPUB_CASH_UPSTREAM_URL for production",
    ]);
    expect(
      deployEnvProblems({ ...env, EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL: "" }),
    ).toEqual([]);
  });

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

describe("deployedEndpoints", () => {
  it("names each public endpoint and the operator key the build ships, defaults included", () => {
    expect(deployedEndpoints({})).toEqual([
      "Nostr relays: none set, the app's recommended list",
      "Nostr search relays: none set, the app's recommended list",
      "Evolu servers: none set, the app's recommended list",
      "Main mint: https://cashu.cz",
      "npub.cash server: https://npub.linky.fit",
      "npub.cash upstream: https://npub.cash",
      "Push server: https://push.linky.fit",
      "Blossom server: https://blossom.primal.net",
      "On-chain operator: none, on-chain transfers hidden",
    ]);
    expect(
      deployedEndpoints({
        EXPO_PUBLIC_NOSTR_RELAYS: "wss://a.example, wss://b.example",
        EXPO_PUBLIC_EVOLU_SERVER_URLS: "wss://evolu.example",
        EXPO_PUBLIC_MAIN_MINT_URL: "https://mint.example",
        EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL: "",
        EXPO_PUBLIC_PUSH_SERVER_URL: "https://push.example",
        ...npub,
      }),
    ).toEqual(
      expect.arrayContaining([
        "Nostr relays: wss://a.example, wss://b.example",
        "Evolu servers: wss://evolu.example",
        "Main mint: https://mint.example",
        "npub.cash upstream: none",
        "Push server: https://push.example",
        `On-chain operator: ${OPERATOR}`,
      ]),
    );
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
