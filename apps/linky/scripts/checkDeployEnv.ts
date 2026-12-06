import {
  blossomServerUrlFromEnv,
  evoluRelayDefaultsFromEnv,
  mainMintUrlFromEnv,
  npubCashServersFromEnv,
  pushServerUrlFromEnv,
} from "@linky-fit/linky-core/platform/appConfig";
import { parseOnchainOperator } from "@linky-fit/linky-core/lib/onchainOperator";

/**
 * Stops a hosted web build whose environment is unfit to ship. Vercel's build
 * command runs it (`build:deploy`), and `build` with `--if-hosted`, which
 * checks only where Vercel sets `VERCEL`, so local and e2e builds pass.
 *
 * The target comes from VERCEL_TARGET_ENV: `production`, a pull request's or
 * branch's `preview`, or the custom environment `nightly` that deploys `main`.
 * Test hooks never ship; production and nightly need a valid operator npub
 * for on-chain transfers, never take plain ws:// relays on localhost, and
 * ship each value the Vite releases built with under its `VITE_*` name.
 */
const TARGETS = ["production", "nightly", "preview"] as const;
type Target = (typeof TARGETS)[number];

type Env = Readonly<Record<string, string | undefined>>;

const isTarget = (value: string | undefined): value is Target =>
  TARGETS.some((target) => target === value);

const urlsOf = (value: string | undefined): ReadonlyArray<string> =>
  (value ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);

/**
 * Each variable the app reads: the names the Vite releases read it under,
 * the first non-empty one winning there, and what the app's own parser
 * makes of a value, so a twin is compared as the app would run it.
 */
const VITE_TWINS: Readonly<
  Record<
    string,
    {
      readonly viteNames: ReadonlyArray<string>;
      readonly parse: (value: string | undefined) => unknown;
    }
  >
> = {
  EXPO_PUBLIC_NOSTR_RELAYS: { viteNames: ["VITE_NOSTR_RELAYS"], parse: urlsOf },
  EXPO_PUBLIC_NOSTR_SEARCH_RELAYS: {
    viteNames: ["VITE_NOSTR_SEARCH_RELAYS"],
    parse: urlsOf,
  },
  EXPO_PUBLIC_EVOLU_SERVER_URLS: {
    viteNames: ["VITE_EVOLU_SERVER_URLS"],
    parse: evoluRelayDefaultsFromEnv,
  },
  EXPO_PUBLIC_MAIN_MINT_URL: {
    viteNames: ["VITE_MAIN_MINT_URL"],
    parse: mainMintUrlFromEnv,
  },
  EXPO_PUBLIC_PUSH_SERVER_URL: {
    viteNames: ["VITE_PUSH_SERVER_URL", "VITE_NOTIFICATION_SERVER_URL"],
    parse: pushServerUrlFromEnv,
  },
  EXPO_PUBLIC_BLOSSOM_SERVER_URL: {
    viteNames: ["VITE_BLOSSOM_SERVER_URL"],
    parse: blossomServerUrlFromEnv,
  },
  EXPO_PUBLIC_NPUB_CASH_SERVER_URL: {
    viteNames: ["VITE_NPUB_CASH_SERVER_URL"],
    parse: (value) => npubCashServersFromEnv(value, undefined).serverUrl,
  },
  EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL: {
    viteNames: ["VITE_NPUB_CASH_UPSTREAM_URL"],
    parse: (value) => npubCashServersFromEnv(undefined, value).upstreamUrl,
  },
  EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB: {
    viteNames: ["VITE_ONCHAIN_OPERATOR_NPUB"],
    parse: (value) => parseOnchainOperator(value)?.npub ?? null,
  },
};

const missedViteValues = (env: Env, target: Target): ReadonlyArray<string> =>
  Object.entries(VITE_TWINS).flatMap(([name, { viteNames, parse }]) => {
    const set = viteNames.filter((viteName) => env[viteName] !== undefined);
    if (set.length === 0) return [];
    const viteValue = set.map((viteName) => env[viteName]).find(Boolean) ?? "";
    const twin = env[name];
    return twin !== undefined &&
      JSON.stringify(parse(twin)) === JSON.stringify(parse(viteValue))
      ? []
      : [`${name} must equal ${set.join(" or ")} for ${target}`];
  });

const operatorProblems = (env: Env, target: Target): ReadonlyArray<string> => {
  const npub = env["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB"];
  if (!npub?.trim())
    return [`EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set for ${target}`];
  return parseOnchainOperator(npub) === null
    ? [`EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not a valid npub for ${target}`]
    : [];
};

export const deployEnvProblems = (env: Env): ReadonlyArray<string> => {
  const target = env["VERCEL_TARGET_ENV"];
  const e2e = env["EXPO_PUBLIC_E2E"]
    ? ["EXPO_PUBLIC_E2E must be unset on a hosted build"]
    : [];
  if (!isTarget(target))
    return [
      ...e2e,
      target === undefined
        ? "VERCEL_TARGET_ENV is not set: enable the project's access to System Environment Variables"
        : `VERCEL_TARGET_ENV ${target} is none of ${TARGETS.join(", ")}`,
    ];
  if (target === "preview") return e2e;
  return [
    ...e2e,
    ...operatorProblems(env, target),
    ...(env["EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS"]
      ? [
          `EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset for ${target}`,
        ]
      : []),
    ...missedViteValues(env, target),
  ];
};

/** The problems of a build that runs on Vercel, which sets `VERCEL`; none elsewhere. */
export const hostedDeployEnvProblems = (env: Env): ReadonlyArray<string> =>
  env["VERCEL"] ? deployEnvProblems(env) : [];

/** A URL's origin, which holds no credential, path or query; null for a value that is no URL with an origin. */
const originOf = (url: string): string | null => {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
};

const shownOrigin = (url: string): string =>
  originOf(url) ?? "not a URL, not shown";

const shownOrigins = (urls: ReadonlyArray<string>): string =>
  urls.length > 0
    ? urls.map(shownOrigin).join(", ")
    : "none set, the app's recommended list";

/** The origins of the endpoints and the public key the build ships, as the app reads them from `env`. */
export const deployedEndpoints = (env: Env): ReadonlyArray<string> => {
  const npubCash = npubCashServersFromEnv(
    env["EXPO_PUBLIC_NPUB_CASH_SERVER_URL"],
    env["EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL"],
  );
  return [
    `Nostr relays: ${shownOrigins(urlsOf(env["EXPO_PUBLIC_NOSTR_RELAYS"]))}`,
    `Nostr search relays: ${shownOrigins(urlsOf(env["EXPO_PUBLIC_NOSTR_SEARCH_RELAYS"]))}`,
    `Evolu servers: ${shownOrigins(evoluRelayDefaultsFromEnv(env["EXPO_PUBLIC_EVOLU_SERVER_URLS"]))}`,
    `Main mint: ${shownOrigin(mainMintUrlFromEnv(env["EXPO_PUBLIC_MAIN_MINT_URL"]))}`,
    `npub.cash server: ${shownOrigin(npubCash.serverUrl)}`,
    `npub.cash upstream: ${npubCash.upstreamUrl === null ? "none" : shownOrigin(npubCash.upstreamUrl)}`,
    `Push server: ${shownOrigin(pushServerUrlFromEnv(env["EXPO_PUBLIC_PUSH_SERVER_URL"]))}`,
    `Blossom server: ${shownOrigin(blossomServerUrlFromEnv(env["EXPO_PUBLIC_BLOSSOM_SERVER_URL"]))}`,
    `On-chain operator: ${parseOnchainOperator(env["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB"])?.npub ?? "none, on-chain transfers hidden"}`,
  ];
};

if (import.meta.main) {
  const hostedOnly = process.argv.includes("--if-hosted");
  if (!hostedOnly || process.env["VERCEL"]) {
    for (const line of deployedEndpoints(process.env)) console.log(line);
    const problems = deployEnvProblems(process.env);
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) process.exit(1);
  }
}
