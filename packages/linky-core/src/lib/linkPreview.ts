import { isRecord } from "../utils/unknown";
import { asNonEmptyString } from "../utils/validation";

/** What a page shows about itself, as the app's link preview endpoint reads it. */
export interface LinkPreview {
  description: string | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  siteName: string;
  title: string;
  url: string;
}

const MAX_PREVIEW_CACHE_SIZE = 200;
const NEGATIVE_PREVIEW_CACHE_TTL_MS = 60_000;

interface PreviewCacheEntry {
  cachedAtMs: number;
  preview: LinkPreview | null;
}

const previewCache = new Map<string, PreviewCacheEntry>();
const previewRequests = new Map<string, Promise<LinkPreview | null>>();

const parseLinkPreview = (value: unknown): LinkPreview | null => {
  if (!isRecord(value)) return null;
  const title = asNonEmptyString(value.title);
  const siteName = asNonEmptyString(value.siteName);
  const url = asNonEmptyString(value.url);
  if (!title || !siteName || !url) return null;
  return {
    description: asNonEmptyString(value.description),
    faviconUrl: asNonEmptyString(value.faviconUrl),
    imageUrl: asNonEmptyString(value.imageUrl),
    siteName,
    title,
    url,
  };
};

/** The preview fetched for `url` in this run: null when it had none, undefined when not fetched or a miss expired. */
export const getCachedPreview = (
  url: string,
): LinkPreview | null | undefined => {
  const entry = previewCache.get(url);
  if (!entry) return undefined;
  if (
    entry.preview === null &&
    Date.now() - entry.cachedAtMs >= NEGATIVE_PREVIEW_CACHE_TTL_MS
  ) {
    previewCache.delete(url);
    return undefined;
  }
  previewCache.delete(url);
  previewCache.set(url, entry);
  return entry.preview;
};

const cachePreview = (url: string, preview: LinkPreview | null) => {
  previewCache.delete(url);
  previewCache.set(url, { cachedAtMs: Date.now(), preview });
  while (previewCache.size > MAX_PREVIEW_CACHE_SIZE) {
    const oldestUrl = previewCache.keys().next().value;
    if (typeof oldestUrl !== "string") return;
    previewCache.delete(oldestUrl);
  }
};

/**
 * Fetches `url`'s preview through the app's endpoint at `origin` (empty for
 * the page's own), once per URL however many messages show it; a miss is
 * fetched again after a minute.
 */
export const loadLinkPreview = (
  url: string,
  origin: string,
): Promise<LinkPreview | null> => {
  const cached = getCachedPreview(url);
  if (cached !== undefined) return Promise.resolve(cached);
  const existing = previewRequests.get(url);
  if (existing) return existing;

  const request = fetch(
    `${origin}/api/link-preview?url=${encodeURIComponent(url)}`,
    {
      headers: { Accept: "application/json" },
    },
  )
    .then(async (response) => {
      if (!response.ok) return null;
      return parseLinkPreview(await response.json());
    })
    .catch(() => null)
    .then((preview) => {
      cachePreview(url, preview);
      previewRequests.delete(url);
      return preview;
    });
  previewRequests.set(url, request);
  return request;
};
