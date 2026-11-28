import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCTION_MINTS } from "@linky-fit/linky-core/utils/mint";

describe("mint presets", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("limits development discovery and recovery to the configured mint", async () => {
    vi.stubEnv("VITE_MAIN_MINT_URL", "http://localhost:3338");
    vi.resetModules();
    const { MAIN_MINT_URL, PRESET_MINTS } = await import("./mint");
    expect(MAIN_MINT_URL).toBe("http://localhost:3338");
    expect(PRESET_MINTS).toEqual(["http://localhost:3338"]);
  });

  it("keeps the normal presets without an environment override", async () => {
    vi.stubEnv("VITE_MAIN_MINT_URL", "");
    vi.resetModules();
    const { MAIN_MINT_URL, PRESET_MINTS } = await import("./mint");
    expect(MAIN_MINT_URL).toBe("https://cashu.cz");
    expect(PRESET_MINTS).toEqual([
      PRODUCTION_MINTS[0],
      "https://testnut.cashu.space",
      ...PRODUCTION_MINTS.slice(1),
    ]);
  });
});
