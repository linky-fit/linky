import { describe, expect, it } from "vitest";
import { installTextCodec } from "./textCodec";

describe("the JavaScriptCore text codec", () => {
  it("round-trips UTF-8 as the platform codec does", () => {
    const platform = { TextEncoder, TextDecoder };
    Object.assign(globalThis, {
      TextEncoder: undefined,
      TextDecoder: undefined,
    });
    try {
      installTextCodec();
      const text = "Ahoj, posílám fakturu 👋 €";
      const bytes = new TextEncoder().encode(text);
      expect(bytes).toEqual(new platform.TextEncoder().encode(text));
      expect(new TextDecoder().decode(bytes)).toBe(text);
      expect(new TextDecoder().decode(bytes.buffer)).toBe(text);
      expect(new TextDecoder().decode(Uint8Array.of(0xff, 0x41))).toBe("�A");
    } finally {
      Object.assign(globalThis, platform);
    }
  });
});
