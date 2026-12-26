import { base64urlnopad } from "@scure/base";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeBase64Fast } from "../lib/privateImageMessage";
import { decodeBase64Url } from "./base64";

const bytesOf = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, index) => (index * 167 + 251) % 256);

describe("base64url", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Stored attachments hold this text and its hash travels in the message, so every released app must read it.
  it.each([
    ["JavaScript", undefined],
    [
      "a phone's native encoder",
      (buffer: ArrayBuffer, urlSafe: boolean) =>
        Buffer.from(buffer).toString(urlSafe ? "base64url" : "base64"),
    ],
  ])("writes unpadded url-safe text with %s", (_, native) => {
    vi.stubGlobal("base64FromArrayBuffer", native);
    for (const length of [0, 1, 2, 3, 4, 5, 60_000, 60_001, 60_002]) {
      const bytes = bytesOf(length);
      const text = encodeBase64Fast(bytes, "url");
      expect(text === base64urlnopad.encode(bytes), `${length} bytes`).toBe(
        true,
      );
      expect(Buffer.compare(decodeBase64Url(text) ?? Buffer.of(0), bytes)).toBe(
        0,
      );
    }
  });

  it("reads padded and standard text, and refuses what is not base64", () => {
    const bytes = new Uint8Array([251, 255, 254, 1]);
    for (const text of ["-__-AQ", "-__-AQ==", "+//+AQ==", " +//+AQ\n"])
      expect(decodeBase64Url(text), text).toEqual(bytes);
    for (const text of ["-__-A", "-__-AR", "-__ -AQ", "-__*AQ"])
      expect(decodeBase64Url(text), text).toBeNull();
  });
});
