import { base64url } from "@scure/base";

// @scure/base uses the browser's own base64 for its padded codecs only, so the
// padding is cut and added here. Re-wrapped so a realm-foreign view (a Node
// Buffer under jsdom) passes its instanceof check.
export const encodeBase64Url = (bytes: Uint8Array): string =>
  base64url
    .encode(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    .replace(/=+$/, "");

/** Tolerates padding and the standard alphabet; null when not base64. */
export const decodeBase64Url = (value: string): Uint8Array | null => {
  const normalized = value
    .trim()
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  try {
    return base64url.decode(
      normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="),
    );
  } catch {
    return null;
  }
};
