import { NonEmptyString100, NonEmptyString1000 } from "@linky-fit/domain";
import { settingIdFor } from "../model/ids";
import { linkyStore, runNow } from "../testing/linky";
import { makeSettingsRepository } from "./settings";

describe("settings repository", () => {
  it("stores one value per key in the app owner", () => {
    const { db, store, appOwner } = linkyStore();
    const settings = makeSettingsRepository(store);
    expect(runNow(settings.get("defaultMint"))).toBeNull();
    runNow(settings.set("defaultMint", "https://a.example"));
    runNow(settings.set("defaultMint", "https://b.example"));
    expect(runNow(settings.get("defaultMint"))).toBe("https://b.example");
    const rows = runNow(db.readTable("setting"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ownerId).toBe(appOwner.id);
    runNow(settings.remove("defaultMint"));
    runNow(settings.remove("allowTestMints"));
    expect(runNow(settings.get("defaultMint"))).toBeNull();
  });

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

  it("writes a value only when it differs from the stored one", () => {
    const { db, store, appOwner } = linkyStore();
    const settings = makeSettingsRepository(store);
    runNow(settings.set("onboardingTutorial", "dismissed"));
    runNow(settings.set("onboardingTutorial", "dismissed"));
    runNow(settings.setRaw("fazole.flag", "on"));
    runNow(settings.setRaw("fazole.flag", "on"));
    expect(runNow(db.ownerUsage(appOwner.id)).mutations).toBe(2);

    runNow(settings.set("allowTestMints", true));
    runNow(settings.set("allowTestMints", false));
    runNow(settings.remove("allowTestMints"));
    runNow(settings.set("allowTestMints", false));
    expect(runNow(settings.get("allowTestMints"))).toBe(false);
    expect(runNow(db.ownerUsage(appOwner.id)).mutations).toBe(6);
  });

  it("reads a value it cannot decode as absent", () => {
    const { store } = linkyStore();
    runNow(
      store.insert("meta", "setting", {
        id: settingIdFor("allowTestMints"),
        key: NonEmptyString100.orThrow("allowTestMints"),
        value: NonEmptyString1000.orThrow("yes"),
      }),
    );
    expect(
      runNow(makeSettingsRepository(store).get("allowTestMints")),
    ).toBeNull();
  });
});
