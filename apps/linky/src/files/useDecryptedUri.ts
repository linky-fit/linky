import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import type { PrivateImageSource } from "@linky-fit/linky-core/lib/privateImageMessage";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useEffect, useState } from "react";
import { decryptedImagesAtom, imageReferenceKey } from "./decryptedImages";

type Loaded =
  | { readonly key: string; readonly uri: string }
  | { readonly key: string; readonly retry: () => void };

/** The file decrypted as a `data:` URI, from the session's in-memory cache, once `load`; null until then and while it loads. A failed one stays failed until its `retry`. */
export const useDecryptedUri = (source: PrivateImageSource, load = true) => {
  const key = imageReferenceKey(source);
  const latest = useLatest(source);
  const cache = useAtomValue(decryptedImagesAtom);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(1);
  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    cache.load(latest.current).then(
      (uri) => !cancelled && setLoaded({ key, uri }),
      (error: unknown) => {
        if (cancelled) return;
        reportAppLog({
          tag: "AttachmentLoadFailed",
          summary: "A photo or PDF could not be loaded",
          payload: {
            attempt,
            fileType: latest.current.fileType,
            reason: error instanceof Error ? error.message : String(error),
          },
        });
        setLoaded({
          key,
          retry: () => {
            setLoaded(null);
            setAttempt(attempt + 1);
          },
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, cache, key, latest, load]);
  return loaded?.key === key ? loaded : null;
};
