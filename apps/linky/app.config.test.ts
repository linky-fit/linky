import { describe, expect, it } from "vitest";
import appConfig from "./app.config";

const config = appConfig({
  projectRoot: import.meta.dirname,
  staticConfigPath: null,
  packageJsonPath: null,
  config: {},
});

describe("app.config", () => {
  it("polls xprem's manifest endpoint, the only path its server answers; eoas strips /manifest to find the server", () => {
    expect(new URL(config.updates?.url ?? "").pathname).toBe("/manifest");
  });
});
