import type { ProfileMetadata } from "@linky-fit/linkstr";
import * as profileCache from "@linky-fit/linky-core/lib/profileCache";
import type { AvatarCache } from "@linky-fit/linky-core/lib/profileCache";
import { localStorageKv } from "./utils/storage";
import { isHttpUrl } from "@linky-fit/linky-core/utils/validation";

export {
  getProfilePictureUrl,
  isDisplayableProfilePictureUrl,
} from "@linky-fit/linky-core/lib/profileCache";

export const loadCachedProfile = (npub: string) =>
  profileCache.loadCachedProfile(localStorageKv, npub);

export const saveCachedProfile = (
  npub: string,
  metadata: ProfileMetadata,
  updatedAt: number,
): void =>
  profileCache.saveCachedProfile(localStorageKv, npub, metadata, updatedAt);

export const loadCachedStatus = (npub: string) =>
  profileCache.loadCachedStatus(localStorageKv, npub);

export const saveCachedStatus = (
  npub: string,
  content: string,
  updatedAt: number,
): void =>
  profileCache.saveCachedStatus(localStorageKv, npub, content, updatedAt);

// Avatar blobs live in CacheStorage so they render offline; keyed by npub.

const AVATAR_CACHE_NAME = "linky_nostr_avatar_cache_v1";

const getCurrentOrigin = (): string | null => {
  try {
    const origin = globalThis.location?.origin;
    if (typeof origin !== "string") return null;
    const trimmed = origin.trim();
    return trimmed || null;
  } catch {
    return null;
  }
};

const canUseCacheStorage = (): boolean => {
  try {
    return typeof caches !== "undefined" && typeof Request !== "undefined";
  } catch {
    return false;
  }
};

const makeAvatarCacheRequest = (npub: string): Request | null => {
  try {
    const origin = getCurrentOrigin();
    if (!origin) return null;
    const url = new URL(
      `/__linky_cache/nostr_avatar/${encodeURIComponent(npub)}`,
      origin,
    );
    return new Request(url.toString());
  } catch {
    return null;
  }
};

const canFetchAvatarAsBlob = (avatarUrl: string): boolean => {
  // Fetching cross-origin images as blobs requires permissive CORS headers.
  // Many image hosts block this; those avatars render via <img src> only.
  try {
    const url = new URL(avatarUrl);
    const origin = getCurrentOrigin();
    if (origin && url.origin === origin) return true;
    // Used for deterministic default avatars.
    return url.hostname.toLowerCase() === "api.dicebear.com";
  } catch {
    return false;
  }
};

/**
 * Single owner of avatar `blob:` URL lifetime, one live URL per npub.
 * Re-loading a cached avatar returns the URL already handed out — a changed
 * <img> src identity would force the browser to reload the image — and a URL
 * is revoked only when its avatar bytes are replaced or released.
 */
const avatarObjectUrlByNpub = new Map<string, string>();

const revokeObjectUrl = (url: string): void => {
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
};

const registerAvatarObjectUrl = (npub: string, blob: Blob): string => {
  const url = URL.createObjectURL(blob);
  const previous = avatarObjectUrlByNpub.get(npub);
  if (previous !== undefined && previous !== url) revokeObjectUrl(previous);
  avatarObjectUrlByNpub.set(npub, url);
  return url;
};

export const releaseAvatarObjectUrl = (npub: string): void => {
  const trimmed = npub.trim();
  const url = avatarObjectUrlByNpub.get(trimmed);
  if (url === undefined) return;
  revokeObjectUrl(url);
  avatarObjectUrlByNpub.delete(trimmed);
};

export const releaseAllAvatarObjectUrls = (): void => {
  for (const url of avatarObjectUrlByNpub.values()) revokeObjectUrl(url);
  avatarObjectUrlByNpub.clear();
};

export const loadCachedProfileAvatarObjectUrl = async (
  npub: string,
): Promise<string | null> => {
  const trimmed = npub.trim();
  if (!trimmed || !canUseCacheStorage()) return null;

  const existing = avatarObjectUrlByNpub.get(trimmed);
  if (existing !== undefined) return existing;

  const req = makeAvatarCacheRequest(trimmed);
  if (!req) return null;

  try {
    const cache = await caches.open(AVATAR_CACHE_NAME);
    const match = await cache.match(req);
    if (!match) return null;
    const blob = await match.blob();
    if (!blob || blob.size <= 0) return null;
    // A concurrent load may have registered while this one awaited.
    return (
      avatarObjectUrlByNpub.get(trimmed) ??
      registerAvatarObjectUrl(trimmed, blob)
    );
  } catch {
    return null;
  }
};

export const cacheProfileAvatarFromUrl = async (
  npub: string,
  avatarUrl: string,
): Promise<string | null> => {
  const trimmed = npub.trim();
  if (!trimmed) return null;
  if (!isHttpUrl(avatarUrl)) return null;
  if (!canFetchAvatarAsBlob(avatarUrl)) return null;
  if (!canUseCacheStorage()) return null;

  const req = makeAvatarCacheRequest(trimmed);
  if (!req) return null;

  try {
    const res = await fetch(avatarUrl);
    if (!res.ok) return null;

    const cache = await caches.open(AVATAR_CACHE_NAME);
    await cache.put(req, res.clone());

    const blob = await res.blob();
    if (!blob || blob.size <= 0) return null;
    return registerAvatarObjectUrl(trimmed, blob);
  } catch {
    return null;
  }
};

export const deleteCachedProfileAvatar = async (
  npub: string,
): Promise<void> => {
  const trimmed = npub.trim();
  if (!trimmed) return;
  releaseAvatarObjectUrl(trimmed);
  if (!canUseCacheStorage()) return;
  const req = makeAvatarCacheRequest(trimmed);
  if (!req) return;

  try {
    const cache = await caches.open(AVATAR_CACHE_NAME);
    await cache.delete(req);
  } catch {
    // ignore
  }
};

/** The browser's CacheStorage copies of profile pictures. */
export const browserAvatarCache: AvatarCache = {
  cache: cacheProfileAvatarFromUrl,
  load: loadCachedProfileAvatarObjectUrl,
  delete: deleteCachedProfileAvatar,
};
