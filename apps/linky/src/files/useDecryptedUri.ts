import { useAtomValue } from "@linky-fit/linkstr-react";
import type { PrivateImageSource } from "@linky-fit/linky-core/lib/privateImageMessage";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useEffect, useState } from "react";
import { decryptedImagesAtom, imageReferenceKey } from "./decryptedImages";

type Loaded =
  | { readonly key: string; readonly uri: string }
  | { readonly key: string; readonly failed: true };

/** The file decrypted as a `data:` URI, from the session's in-memory cache, once `load`; null until then and while it loads. */
export const useDecryptedUri = (source: PrivateImageSource, load = true) => {
  const key = imageReferenceKey(source);
  const latest = useLatest(source);
  const cache = useAtomValue(decryptedImagesAtom);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    cache.load(latest.current).then(
      (uri) => !cancelled && setLoaded({ key, uri }),
      () => !cancelled && setLoaded({ key, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [cache, key, latest, load]);
  return loaded?.key === key ? loaded : null;
};
