import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import appConfig from "../app.config";

const config = appConfig({
  projectRoot: `${import.meta.dirname}/..`,
  staticConfigPath: null,
  packageJsonPath: null,
  config: {},
});

describe("app.config", () => {
  it("holds iOS in portrait only, as the Capacitor shell does", () => {
    expect(config.ios?.infoPlist?.["UISupportedInterfaceOrientations"]).toEqual(
      ["UIInterfaceOrientationPortrait"],
    );
    expect(config.orientation).toBe("portrait");
  });

  it("links the EAS project beside the release's changelog and commit", () => {
    expect(config.extra).toEqual({
      eas: { projectId: "4343b9b1-231e-47d8-93d2-61fc8b74c0c7" },
      changelog: expect.any(String),
      commit: expect.any(String),
    });
  });
});

describe("the phone icon and splash", () => {
  /** A PNG's width and height, from its IHDR chunk. */
  const pngSize = (path: string) => {
    const png = readFileSync(join(import.meta.dirname, "..", path));
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
  };

  it("are the Capacitor shell's icons, on its launch background", () => {
    expect(pngSize(config.icon ?? "")).toEqual([1024, 1024]);
    const adaptive = config.android?.adaptiveIcon;
    expect(pngSize(adaptive?.foregroundImage ?? "")).toEqual([432, 432]);
    expect(adaptive?.backgroundColor).toBe("#FFFFFF");
    const splash = config.plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen",
    );
    expect(splash).toEqual([
      "expo-splash-screen",
      expect.objectContaining({
        image: adaptive?.foregroundImage,
        backgroundColor: "#0b1222",
      }),
    ]);
  });
});

describe("the release", () => {
  const configWith = (env: Record<string, string>) => {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      return appConfig({
        projectRoot: `${import.meta.dirname}/..`,
        staticConfigPath: null,
        packageJsonPath: null,
        config: {},
      });
    } finally {
      process.env = saved;
    }
  };

  it("takes the version and the changelog from this app", async () => {
    const manifest = await import("../package.json");
    expect(config.version).toBe(manifest.version);
    expect(config.extra?.["changelog"]).toContain(`## [${manifest.version}]`);
  });

  it("records the commit Vercel builds, cut to seven characters", () => {
    expect(
      configWith({ VERCEL_GIT_COMMIT_SHA: "0123456789abcdef" }).extra?.[
        "commit"
      ],
    ).toBe("0123456");
  });
});
