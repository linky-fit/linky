import {
  blossomServerUrlFromEnv,
  evoluRelayDefaultsFromEnv,
  mainMintUrlFromEnv,
  npubCashServersFromEnv,
  pushServerUrlFromEnv,
} from "@linky-fit/linky-core/platform/appConfig";
import { parseOnchainOperator } from "@linky-fit/linky-core/lib/onchainOperator";

const TARGETS = ["production", "nightly", "preview"] as const;
type Env = Readonly<Record<string, string | undefined>>;
const urlsOf = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);

const TWINS: ReadonlyArray<
  readonly [string, ReadonlyArray<string>, (v: string | undefined) => unknown]
> = [
  ["EXPO_PUBLIC_NOSTR_RELAYS", ["VITE_NOSTR_RELAYS"], urlsOf],
  ["EXPO_PUBLIC_NOSTR_SEARCH_RELAYS", ["VITE_NOSTR_SEARCH_RELAYS"], urlsOf],
  [
    "EXPO_PUBLIC_EVOLU_SERVER_URLS",
    ["VITE_EVOLU_SERVER_URLS"],
    evoluRelayDefaultsFromEnv,
  ],
  ["EXPO_PUBLIC_MAIN_MINT_URL", ["VITE_MAIN_MINT_URL"], mainMintUrlFromEnv],
  [
    "EXPO_PUBLIC_PUSH_SERVER_URL",
    ["VITE_PUSH_SERVER_URL", "VITE_NOTIFICATION_SERVER_URL"],
    pushServerUrlFromEnv,
  ],
  [
    "EXPO_PUBLIC_BLOSSOM_SERVER_URL",
    ["VITE_BLOSSOM_SERVER_URL"],
    blossomServerUrlFromEnv,
  ],
  [
    "EXPO_PUBLIC_NPUB_CASH_SERVER_URL",
    ["VITE_NPUB_CASH_SERVER_URL"],
    (v) => npubCashServersFromEnv(v, undefined).serverUrl,
  ],
  [
    "EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL",
    ["VITE_NPUB_CASH_UPSTREAM_URL"],
    (v) => npubCashServersFromEnv(undefined, v).upstreamUrl,
  ],
  [
    "EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB",
    ["VITE_ONCHAIN_OPERATOR_NPUB"],
    (v) => parseOnchainOperator(v)?.npub ?? null,
  ],
];

export const deployEnvProblems = (env: Env): ReadonlyArray<string> => {
  const target = env["VERCEL_TARGET_ENV"];
  const e2e = env["EXPO_PUBLIC_E2E"]
    ? ["EXPO_PUBLIC_E2E must be unset on a hosted build"]
    : [];
  if (!TARGETS.some((t) => t === target))
    return [
      ...e2e,
      target === undefined
        ? "VERCEL_TARGET_ENV is not set: enable the project's access to System Environment Variables"
        : `VERCEL_TARGET_ENV ${target} is none of ${TARGETS.join(", ")}`,
    ];
  if (target === "preview") return e2e;
  const npub = env["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB"];
  return [
    ...e2e,
    ...(!npub?.trim()
      ? [`EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set for ${target}`]
      : parseOnchainOperator(npub) === null
        ? [
            `EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not a valid npub for ${target}`,
          ]
        : []),
    ...(env["EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS"]
      ? [
          `EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset for ${target}`,
        ]
      : []),
    ...TWINS.flatMap(([name, vites, parse]) => {
      const set = vites.filter((v) => env[v] !== undefined);
      if (set.length === 0) return [];
      const viteVal = set.map((v) => env[v]).find(Boolean) ?? "";
      const twin = env[name];
      return twin !== undefined &&
        JSON.stringify(parse(twin)) === JSON.stringify(parse(viteVal))
        ? []
        : [`${name} must equal ${set.join(" or ")} for ${target}`];
    }),
  ];
};

const originOf = (url: string) => {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? "not a URL, not shown" : origin;
  } catch {
    return "not a URL, not shown";
  }
};
const originsOf = (urls: ReadonlyArray<string>) =>
  urls.length > 0
    ? urls.map(originOf).join(", ")
    : "none set, the app's recommended list";

export const deployedEndpoints = (env: Env): ReadonlyArray<string> => {
  const nc = npubCashServersFromEnv(
    env["EXPO_PUBLIC_NPUB_CASH_SERVER_URL"],
    env["EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL"],
  );
  return [
    `Nostr relays: ${originsOf(urlsOf(env["EXPO_PUBLIC_NOSTR_RELAYS"]))}`,
    `Nostr search relays: ${originsOf(urlsOf(env["EXPO_PUBLIC_NOSTR_SEARCH_RELAYS"]))}`,
    `Evolu servers: ${originsOf(evoluRelayDefaultsFromEnv(env["EXPO_PUBLIC_EVOLU_SERVER_URLS"]))}`,
    `Main mint: ${originOf(mainMintUrlFromEnv(env["EXPO_PUBLIC_MAIN_MINT_URL"]))}`,
    `npub.cash server: ${originOf(nc.serverUrl)}`,
    `npub.cash upstream: ${nc.upstreamUrl === null ? "none" : originOf(nc.upstreamUrl)}`,
    `Push server: ${originOf(pushServerUrlFromEnv(env["EXPO_PUBLIC_PUSH_SERVER_URL"]))}`,
    `Blossom server: ${originOf(blossomServerUrlFromEnv(env["EXPO_PUBLIC_BLOSSOM_SERVER_URL"]))}`,
    `On-chain operator: ${parseOnchainOperator(env["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB"])?.npub ?? "none, on-chain transfers hidden"}`,
  ];
};

if (
  import.meta.main &&
  (!process.argv.includes("--if-hosted") || process.env["VERCEL"])
) {
  for (const line of deployedEndpoints(process.env)) console.log(line);
  const problems = deployEnvProblems(process.env);
  for (const p of problems) console.error(p);
  if (problems.length > 0) process.exit(1);
}
