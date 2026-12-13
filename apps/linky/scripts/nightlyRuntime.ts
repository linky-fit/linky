import { spawnSync } from "node:child_process";
import { Option, Schema } from "effect";

const Fingerprint = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/));
const decodeExpo = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ runtimeVersion: Fingerprint })),
);
const decodeEas = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        status: Schema.Literal("FINISHED"),
        completedAt: Schema.DateFromString,
        submittedBuild: Schema.NullOr(
          Schema.Struct({
            platform: Schema.Literals(["ANDROID", "IOS"]),
            appIdentifier: Schema.NonEmptyString,
            buildProfile: Schema.NonEmptyString,
            distribution: Schema.NonEmptyString,
            runtime: Schema.NullishOr(
              Schema.Struct({ version: Schema.NonEmptyString }),
            ),
          }),
        ),
      }),
    ),
  ),
);

export function nightlyRuntime(
  platform: "android" | "ios",
  expo: string,
  eas: string,
) {
  const local = decodeExpo(expo);
  if (Option.isNone(local)) throw new Error("Invalid Expo output");
  const submissions = decodeEas(eas);
  if (Option.isNone(submissions)) throw new Error("Invalid EAS output");

  const latest = submissions.value
    .toSorted((a, b) => b.completedAt.getTime() - a.completedAt.getTime())
    .find(
      ({ submittedBuild: build }) =>
        build?.platform === platform.toUpperCase() &&
        build.appIdentifier === "fit.linky.app" &&
        build.buildProfile === "production" &&
        build.distribution === "STORE",
    )?.submittedBuild;
  if (!latest)
    return { skip: `No finished production store submission for ${platform}` };
  if (!latest.runtime) throw new Error("Invalid EAS output");
  if (latest.runtime.version !== local.value.runtimeVersion)
    return {
      skip: `The ${platform} fingerprint differs from the latest production submission`,
    };
  return { runtime: local.value.runtimeVersion };
}

function output(command: string, ...args: string[]) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed`);
  return result.stdout;
}

if (import.meta.main) {
  const platform = process.argv[2];
  if (platform !== "android" && platform !== "ios")
    throw new Error("Expected android or ios");
  const result = nightlyRuntime(
    platform,
    output(
      "node_modules/.bin/expo-updates",
      "runtimeversion:resolve",
      "--platform",
      platform,
      "--workflow",
      "managed",
    ),
    output(
      "eas",
      "submit:list",
      "-p",
      platform,
      "--status",
      "finished",
      "--json",
      "--limit",
      "50",
    ),
  );
  if (result.runtime) console.log(result.runtime);
  else console.error(result.skip);
}
