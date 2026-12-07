import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { CzechIban } from "../domain";
import { testStore } from "../services/testing/fakes";
import {
  makeSettingsRepository,
  readShop,
  saveShop,
  SHOP_SETTING_KEY,
} from "./shop";

describe("the shop profile", () => {
  it("is absent until saved, then reads back with or without a bank account", async () => {
    const settings = makeSettingsRepository(testStore());
    expect(await Effect.runPromise(readShop(settings))).toBeNull();
    const shop = {
      name: "Kavárna U Fazole",
      iban: CzechIban.make("CZ6508000000192000145399"),
      picture: null,
    };
    await Effect.runPromise(saveShop(settings, shop));
    expect(await Effect.runPromise(readShop(settings))).toEqual(shop);
    await Effect.runPromise(saveShop(settings, { ...shop, iban: null }));
    expect(await Effect.runPromise(readShop(settings))).toEqual({
      ...shop,
      iban: null,
    });
  });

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
