const MAX_SVG_CACHE = 200;
const svgXmlCache = new Map<string, string>();
const svgInFlight = new Map<string, Promise<string>>();

/** Returns a cached SVG body when already fetched, else undefined. */
export const getCachedSvg = (uri: string): string | undefined =>
  svgXmlCache.get(uri);

/** Fetches an SVG body once, sharing in-flight requests and caching up to `MAX_SVG_CACHE` entries. */
export const fetchCachedSvg = (uri: string): Promise<string> => {
  const cached = svgXmlCache.get(uri);
  if (cached !== undefined) return Promise.resolve(cached);
  const existing = svgInFlight.get(uri);
  if (existing !== undefined) return existing;
  const pending = (async () => {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`${uri} answered ${response.status}`);
    const text = await response.text();
    if (svgXmlCache.size >= MAX_SVG_CACHE) {
      const oldest = svgXmlCache.keys().next().value;
      if (oldest !== undefined) svgXmlCache.delete(oldest);
    }
    svgXmlCache.set(uri, text);
    return text;
  })().finally(() => {
    if (svgInFlight.get(uri) === pending) svgInFlight.delete(uri);
  });
  svgInFlight.set(uri, pending);
  return pending;
};

/** Clears the in-memory SVG avatar cache; for tests. */
export const clearAvatarPhotoCache = (): void => {
  svgXmlCache.clear();
  svgInFlight.clear();
};

type PhotoListener = (uri: string, viewTag: number) => void;
let listener: PhotoListener | undefined;

export function observeAvatarPhotos(onLoad: PhotoListener) {
  listener = onLoad;
  return () => {
    if (listener === onLoad) listener = undefined;
  };
}

export function avatarPhotoLoaded(uri: string, tag: number | null | undefined) {
  if (tag != null) listener?.(uri, tag);
}
