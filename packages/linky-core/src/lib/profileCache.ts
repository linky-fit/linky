import { ProfileMetadata } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Schema } from "effect";
import { readKvJson, writeKvJson } from "../utils/storage";
import { isHttpUrl } from "../utils/validation";

/**
 * v2 profile caches, keyed by npub. `updatedAt` is the Nostr event
 * `created_at`, so newest-wins survives across sessions: the watch handler
 * ignores facts that are not strictly newer than what is cached here.
 */

export const PROFILE_PREFIX = "linky_nostr_profile_v2:";
export const STATUS_PREFIX = "linky_nostr_status_v2:";

const CachedProfile = Schema.Struct({
  metadata: ProfileMetadata,
  updatedAt: Schema.Number,
});
export type CachedProfile = typeof CachedProfile.Type;

const CachedStatus = Schema.Struct({
  /** Raw kind-30315 content; empty string means the status was cleared. */
  content: Schema.String,
  updatedAt: Schema.Number,
});
type CachedStatus = typeof CachedStatus.Type;

export const loadCachedProfile = (
  kv: KeyValueStorage,
  npub: string,
): CachedProfile | null =>
  readKvJson(kv, PROFILE_PREFIX + npub, Schema.NullOr(CachedProfile), null);

export const saveCachedProfile = (
  kv: KeyValueStorage,
  npub: string,
  metadata: ProfileMetadata,
  updatedAt: number,
): void => {
  writeKvJson(kv, PROFILE_PREFIX + npub, { metadata, updatedAt });
};

export const loadCachedStatus = (
  kv: KeyValueStorage,
  npub: string,
): CachedStatus | null =>
  readKvJson(kv, STATUS_PREFIX + npub, Schema.NullOr(CachedStatus), null);

export const saveCachedStatus = (
  kv: KeyValueStorage,
  npub: string,
  content: string,
  updatedAt: number,
): void => {
  writeKvJson(kv, STATUS_PREFIX + npub, { content, updatedAt });
};

const isDataImageUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    if (url.protocol !== "data:") return false;
    return /^image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(url.pathname);
  } catch {
    return false;
  }
};

export const isDisplayableProfilePictureUrl = (
  value: unknown,
): value is string => {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return isHttpUrl(trimmed) || isDataImageUrl(trimmed);
};

export const getProfilePictureUrl = (
  metadata: ProfileMetadata | null | undefined,
): string | null => {
  const picture = metadata?.picture;
  return isDisplayableProfilePictureUrl(picture) ? picture.trim() : null;
};

/**
 * Offline copies of profile pictures as page-local URLs, where the platform
 * keeps them; `cache` and `load` answer null when there is none.
 */
export interface AvatarCache {
  readonly cache: (npub: string, url: string) => Promise<string | null>;
  readonly load: (npub: string) => Promise<string | null>;
  readonly delete: (npub: string) => Promise<void>;
}
