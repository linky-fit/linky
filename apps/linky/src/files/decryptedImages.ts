import {
  decryptPrivateImageDataUri,
  type PrivateImageSource,
} from "@linky-fit/linky-core/lib/privateImageMessage";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { Atom } from "effect/reactivity";

export const DECRYPTED_BYTES_KEPT = 16 * 1024 * 1024;

export const imageReferenceKey = (s: PrivateImageSource): string =>
  JSON.stringify([
    s.url,
    s.encryptedSha256,
    s.encryptedSize,
    s.storageEncoding,
    s.key,
    s.nonce,
    s.originalSha256,
    s.fileType,
  ]);

export const makeDecryptedImageCache = (
  decrypt: (source: PrivateImageSource) => Promise<string>,
  maxBytes: number,
  maxConcurrent = 2,
) => {
  const entries = new Map<
    string,
    { readonly loading: Promise<string>; bytes: number }
  >();
  const pending: Array<() => void> = [];
  let active = 0;
  let total = 0;
  const drain = () => {
    while (active < maxConcurrent && pending.length > 0) {
      const start = pending.shift();
      if (!start) break;
      active += 1;
      start();
    }
  };
  const enqueue = (source: PrivateImageSource) =>
    new Promise<string>((resolve, reject) => {
      pending.push(() =>
        decrypt(source)
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            if (pending.length > 0) setTimeout(drain, 0);
          }),
      );
      drain();
    });
  return {
    load: (source: PrivateImageSource): Promise<string> => {
      const key = imageReferenceKey(source);
      const known = entries.get(key);
      if (known) {
        entries.delete(key);
        entries.set(key, known);
        return known.loading;
      }
      const entry = { loading: enqueue(source), bytes: 0 };
      entries.set(key, entry);
      entry.loading.then(
        (uri) => {
          if (entries.get(key) !== entry) return;
          entry.bytes = uri.length;
          total += entry.bytes;
          for (const [k, e] of entries) {
            if (total <= maxBytes) break;
            entries.delete(k);
            total -= e.bytes;
          }
        },
        () => {
          if (entries.get(key) === entry) entries.delete(key);
        },
      );
      return entry.loading;
    },
    clear: () => {
      entries.clear();
      total = 0;
    },
  };
};

export const decryptedImagesAtom = Atom.keepAlive(
  Atom.make((get) => {
    get(currentPubkeyAtom);
    const cache = makeDecryptedImageCache(
      decryptPrivateImageDataUri,
      DECRYPTED_BYTES_KEPT,
    );
    get.addFinalizer(cache.clear);
    return cache;
  }),
);
