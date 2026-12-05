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
});
