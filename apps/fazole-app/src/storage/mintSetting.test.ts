import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { testStore } from "../services/testing/fakes";
import {
  MINT_SETTING_KEY,
  parseMintUrlInput,
  readMintUrl,
  saveMintUrl,
} from "./mintSetting";
import { makeSettingsRepository } from "./shop";

describe("the mint setting", () => {
  it("is the config's mint until the merchant picks another", async () => {
    const settings = makeSettingsRepository(testStore());
    expect(
      await Effect.runPromise(readMintUrl(settings, "https://cashu.cz")),
    ).toBe("https://cashu.cz");
    await Effect.runPromise(saveMintUrl(settings, "https://kashu.me"));
    expect(
      await Effect.runPromise(readMintUrl(settings, "https://cashu.cz")),
    ).toBe("https://kashu.me");
  });

  it("falls back to the config's mint when the stored value is no mint", async () => {
    const settings = makeSettingsRepository(testStore());
    await Effect.runPromise(settings.setRaw(MINT_SETTING_KEY, "not a url"));
    expect(
      await Effect.runPromise(readMintUrl(settings, "https://cashu.cz")),
    ).toBe("https://cashu.cz");
  });
});

describe("parseMintUrlInput", () => {
  it("takes a mint URL or a bare host, and nothing else", () => {
    expect(parseMintUrlInput(" kashu.me ")).toBe("https://kashu.me");
    expect(parseMintUrlInput("https://mint.minibits.cash/Bitcoin/")).toBe(
      "https://mint.minibits.cash/Bitcoin",
    );
    expect(parseMintUrlInput("http://localhost:3338")).toBe(
      "http://localhost:3338",
    );
    expect(parseMintUrlInput("")).toBeNull();
    expect(parseMintUrlInput("mint")).toBeNull();
    expect(parseMintUrlInput("not a url")).toBeNull();
  });
});
