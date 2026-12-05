/**
 * Stops a web build Vercel deploys to production or nightly when its
 * environment is unfit to ship: on-chain transfers need the operator's npub,
 * and plain ws:// relays on localhost are for the local stack only.
 */
export const deployEnvProblems = (
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> => {
  const target = env["VERCEL_TARGET_ENV"] ?? env["VERCEL_ENV"];
  if (target === undefined || target === "preview" || target === "development")
    return [];
  return [
    ...(env["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB"]?.trim()
      ? []
      : ["EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB is not set"]),
    ...(env["EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS"]
      ? ["EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS must be unset"]
      : []),
  ].map((problem) => `${problem} for the ${target} deployment`);
};

if (import.meta.main) {
  const problems = deployEnvProblems(process.env);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
