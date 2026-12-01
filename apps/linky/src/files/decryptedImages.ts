import {
  decryptPrivateImageDataUri,
  type PrivateImageSource,
} from "@linky-fit/linky-core/lib/privateImageMessage";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { Atom } from "effect/reactivity";

/** 16 MB of `data:` URIs: four photos at the 3 MB attachment limit, or dozens of typical listing photos. */
export const DECRYPTED_BYTES_KEPT = 16 * 1024 * 1024;

/** Every field a cold load checks, so a reference differing in any of them is decrypted and checked afresh. */
export const imageReferenceKey = (source: PrivateImageSource): string =>
  JSON.stringify([
    source.url,
    source.encryptedSha256,
    source.encryptedSize,
    source.storageEncoding,
    source.key,
    source.nonce,
    source.originalSha256,
    source.fileType,
  ]);

interface Entry {
  readonly loading: Promise<string>;
  bytes: number;
}

/**
 * Decrypted photos by their whole reference, so rows scrolled back into view
 * do not download again; the least recently used leave first once the
 * decrypted `data:` URIs pass `maxBytes`.
 */
export const makeDecryptedImageCache = (
  decrypt: (source: PrivateImageSource) => Promise<string>,
  maxBytes: number,
) => {
  const entries = new Map<string, Entry>();
  let total = 0;
  const evict = () => {
    for (const [key, entry] of entries) {
      if (total <= maxBytes) return;
      entries.delete(key);
      total -= entry.bytes;
    }
  };
  return {
    load: (source: PrivateImageSource): Promise<string> => {
      const key = imageReferenceKey(source);
      const known = entries.get(key);
      if (known) {
        entries.delete(key);
        entries.set(key, known);
        return known.loading;
      }
      const entry: Entry = { loading: decrypt(source), bytes: 0 };
      entries.set(key, entry);
      entry.loading.then(
        (uri) => {
          if (entries.get(key) !== entry) return;
          entry.bytes = uri.length;
          total += entry.bytes;
          evict();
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

/** The session identity's decrypted photos, dropped when the identity changes or signs out. */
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
