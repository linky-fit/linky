import { isLightningAddress } from "./lightningAddress";

export interface ParsedLnurlPayMetadata {
  description: string | null;
  lightningAddress: string | null;
}

export const parseLnurlPayMetadata = (
  metadata: string | null,
): ParsedLnurlPayMetadata | null => {
  if (!metadata) return null;
  try {
    const parsed: unknown = JSON.parse(metadata);
    if (!Array.isArray(parsed)) return null;
    let hasTextPlain = false;
    let description: string | null = null;
    let lightningAddress: string | null = null;
    for (const entry of parsed) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const [mime, value] = entry;
      if (typeof mime !== "string" || typeof value !== "string") continue;
      const normalizedMime = mime.trim().toLowerCase();
      if (normalizedMime === "text/plain") {
        hasTextPlain = true;
        const trimmed = value.trim();
        if (trimmed && description === null) description = trimmed;
      } else if (normalizedMime === "text/identifier") {
        const trimmed = value.trim();
        if (lightningAddress === null && isLightningAddress(trimmed)) {
          lightningAddress = trimmed;
        }
      }
    }
    return hasTextPlain ? { description, lightningAddress } : null;
  } catch {
    return null;
  }
};

/** Extracts the `text/plain` entry when a Lightning description holds LUD-06 metadata JSON. */
export const formatLightningDescription = (
  description: string | null,
): string | null => {
  if (!description) return description;
  const trimmed = description.trim();
  if (!trimmed.startsWith("[")) return description;
  const parsed = parseLnurlPayMetadata(trimmed);
  return parsed ? parsed.description : description;
};
