import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { testStore } from "../services/testing/fakes";
import { makeSettingsRepository, readShop, SHOP_SETTING_KEY } from "./shop";

describe("the shop profile", () => {
  it("reads a profile saved before shops had pictures", async () => {
    const settings = makeSettingsRepository(testStore());
    await Effect.runPromise(
      settings.setRaw(SHOP_SETTING_KEY, '{"name":"Kavárna"}'),
    );
    expect(await Effect.runPromise(readShop(settings))).toEqual({
      name: "Kavárna",
      iban: null,
      picture: null,
    });
  });
});
