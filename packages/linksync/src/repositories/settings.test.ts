import { linkyStore, runNow } from "../testing/linky";
import { makeSettingsRepository } from "./settings";

describe("settings repository", () => {
  it("stores values in their synced text encoding", () => {
    const { db, store } = linkyStore();
    const settings = makeSettingsRepository(store);
    runNow(settings.set("allowTestMints", false));
    runNow(settings.set("displayCurrencies", ["CZK"]));
    const values = runNow(db.readTable("setting")).map((row) => row.value);
    expect(values).toEqual(expect.arrayContaining(["0", '["CZK"]']));
    expect(runNow(settings.get("allowTestMints"))).toBe(false);
    expect(runNow(settings.get("displayCurrencies"))).toEqual(["CZK"]);
  });
});
