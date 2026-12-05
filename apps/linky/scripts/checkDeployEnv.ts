/**
 * Stops a hosted web build whose environment is unfit to ship. Vercel's build
 * command runs it (`build:deploy`), and `build` with `--if-hosted`, which
 * checks only where Vercel sets `VERCEL`, so local and e2e builds pass.
 *
 * The target comes from VERCEL_TARGET_ENV: `production`, a pull request's or
 * branch's `preview`, or the custom environment `nightly` that deploys `main`.
 * Test hooks never ship; production and nightly need the operator's npub for
 * on-chain transfers and never take plain ws:// relays on localhost.
 */
const TARGETS = ["production", "nightly", "preview"] as const;
type Target = (typeof TARGETS)[number];

const isTarget = (value: string | undefined): value is Target =>
  TARGETS.some((target) => target === value);

export const deployEnvProblems = (
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> => {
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
    ...(env["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB"]?.trim()
      ? []
      : [`EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set for ${target}`]),
    ...(env["EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS"]
      ? [
          `EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset for ${target}`,
        ]
      : []),
  ];
};

/** The problems of a build that runs on Vercel, which sets `VERCEL`; none elsewhere. */
export const hostedDeployEnvProblems = (
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> => (env["VERCEL"] ? deployEnvProblems(env) : []);

if (import.meta.main) {
  const problems = process.argv.includes("--if-hosted")
    ? hostedDeployEnvProblems(process.env)
    : deployEnvProblems(process.env);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
