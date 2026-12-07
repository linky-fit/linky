import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { testStore } from "../services/testing/fakes";
import { BITCOIN_QR_SETTING_KEY, readBitcoinQrMode } from "./bitcoinQrSetting";
import { makeSettingsRepository } from "./shop";

describe("the Bitcoin QR setting", () => {
  it("reads the combined mode the first release stored as universal", async () => {
    const settings = makeSettingsRepository(testStore());
    await Effect.runPromise(
      settings.setRaw(BITCOIN_QR_SETTING_KEY, "combined"),
    );
    expect(await Effect.runPromise(readBitcoinQrMode(settings))).toBe(
      "universal",
    );
  });
});
