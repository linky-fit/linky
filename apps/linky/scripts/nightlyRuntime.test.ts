import { expect, it } from "vitest";
import { nightlyRuntime } from "./nightlyRuntime";

const fingerprint = "a".repeat(40);
const local = JSON.stringify({ runtimeVersion: fingerprint });
const submission = {
  status: "FINISHED",
  completedAt: "2026-12-10T11:43:08Z",
  submittedBuild: {
    platform: "IOS",
    appIdentifier: "fit.linky.app",
    buildProfile: "production",
    distribution: "STORE",
    runtime: { version: fingerprint },
  },
};

it("accepts the submitted production fingerprint for the selected platform", () => {
  expect(nightlyRuntime("ios", local, JSON.stringify([submission]))).toEqual({
    runtime: fingerprint,
  });
});

it("ignores a newer notarization submission without an OTA runtime", () => {
  const notarization = {
    ...submission,
    completedAt: "2026-12-11T11:43:08Z",
    submittedBuild: {
      ...submission.submittedBuild,
      buildProfile: "notarization",
      runtime: null,
    },
  };
  expect(
    nightlyRuntime("ios", local, JSON.stringify([submission, notarization])),
  ).toEqual({ runtime: fingerprint });
});

it("skips even if an older submission matches", () => {
  const latest = {
    ...submission,
    completedAt: "2026-12-11T11:43:08Z",
    submittedBuild: {
      ...submission.submittedBuild,
      runtime: { version: "b".repeat(40) },
    },
  };
  expect(
    nightlyRuntime("ios", local, JSON.stringify([submission, latest])),
  ).toHaveProperty("skip");
});

it("skips when there are no production store submissions", () => {
  const submissions = [
    { appIdentifier: "fit.linky.expo.dev" },
    { distribution: "INTERNAL" },
    { buildProfile: "nightly" },
    { buildProfile: "notarization" },
    { platform: "ANDROID" },
  ].map((fields) => ({
    ...submission,
    submittedBuild: { ...submission.submittedBuild, ...fields },
  }));
  expect(
    nightlyRuntime("ios", local, JSON.stringify(submissions)),
  ).toHaveProperty("skip");
  expect(nightlyRuntime("android", local, "[]")).toHaveProperty("skip");
});

it.each([
  [local, "secret"],
  [
    local,
    JSON.stringify([
      {
        ...submission,
        submittedBuild: { ...submission.submittedBuild, runtime: null },
      },
    ]),
  ],
  [local, JSON.stringify([{ ...submission, completedAt: "secret" }])],
  [
    local,
    JSON.stringify([
      {
        ...submission,
        submittedBuild: { ...submission.submittedBuild, runtime: {} },
      },
    ]),
  ],
  [JSON.stringify({ runtimeVersion: "secret" }), "[]"],
])("fails on malformed CLI output without echoing it", (expo, eas) => {
  expect(() => nightlyRuntime("ios", expo, eas)).toThrow(
    /^Invalid (Expo|EAS) output$/,
  );
});
