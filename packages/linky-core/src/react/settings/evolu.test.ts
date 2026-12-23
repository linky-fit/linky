import { afterEach, expect, it } from "vitest";
import { installFallbackLanguage } from "../../utils/formatting";
import { timestampToDate } from "./evolu";

afterEach(() => installFallbackLanguage(() => ""));

it("formats a history timestamp in the app's language", () => {
  const millis = Date.UTC(2026, 11, 23, 12, 30);
  const timestamp = new Uint8Array(16);
  new DataView(timestamp.buffer).setBigUint64(0, BigInt(millis) << 16n);

  for (const [lang, locale] of [
    ["en", "en-US"],
    ["cs", "cs-CZ"],
    ["de", "de-DE"],
  ] as const) {
    installFallbackLanguage(() => lang);
    expect(timestampToDate(timestamp)).toBe(
      new Date(millis).toLocaleString(locale),
    );
  }
});
