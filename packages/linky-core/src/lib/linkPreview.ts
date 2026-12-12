import { isRecord } from "../utils/unknown";
import { asNonEmptyString as ne } from "../utils/validation";
export interface LinkPreview {
  description: string | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  siteName: string;
  title: string;
  url: string;
}
const cache = new Map<string, { at: number; preview: LinkPreview | null }>();
const pending = new Map<string, Promise<LinkPreview | null>>();
const parse = (v: unknown): LinkPreview | null => {
  if (!isRecord(v)) return null;
  const title = ne(v.title);
  const siteName = ne(v.siteName);
  const url = ne(v.url);
  if (!title || !siteName || !url) return null;
  return {
    description: ne(v.description),
    faviconUrl: ne(v.faviconUrl),
    imageUrl: ne(v.imageUrl),
    siteName,
    title,
    url,
  };
};
export const getCachedPreview = (
  url: string,
): LinkPreview | null | undefined => {
  const e = cache.get(url);
  if (!e) return undefined;
  if (e.preview === null && Date.now() - e.at >= 60_000) {
    cache.delete(url);
    return undefined;
  }
  cache.delete(url);
  cache.set(url, e);
  return e.preview;
};
export const loadLinkPreview = (
  url: string,
  origin: string,
): Promise<LinkPreview | null> => {
  const hit = getCachedPreview(url);
  if (hit !== undefined) return Promise.resolve(hit);
  const ex = pending.get(url);
  if (ex) return ex;
  const req = fetch(
    `${origin}/api/link-preview?url=${encodeURIComponent(url)}`,
    {
      headers: { Accept: "application/json" },
    },
  )
    .then(async (r) => (r.ok ? parse(await r.json()) : null))
    .catch(() => null)
    .then((preview) => {
      cache.delete(url);
      cache.set(url, { at: Date.now(), preview });
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
      pending.delete(url);
      return preview;
    });
  pending.set(url, req);
  return req;
};
