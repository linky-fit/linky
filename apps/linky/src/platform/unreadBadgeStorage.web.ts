import { Schema } from "effect";
import { UnreadBadge } from "../push/unreadBadge";

const isBadge = Schema.is(UnreadBadge);

/** Serialize concurrent pushes and page updates in one read/write transaction. */
export async function updateStoredBadge(
  update: (previous: UnreadBadge | null) => UnreadBadge | null,
): Promise<UnreadBadge | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("linky.unreadBadge", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("badge");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<UnreadBadge | null>((resolve, reject) => {
      const tx = db.transaction("badge", "readwrite");
      const store = tx.objectStore("badge");
      const request = store.get("current");
      let next: UnreadBadge | null = null;
      request.onsuccess = () => {
        const value: unknown = request.result;
        const previous = isBadge(value) ? value : null;
        next = update(previous);
        if (next === previous) return;
        if (next) store.put(next, "current");
        else store.clear();
      };
      tx.oncomplete = () => resolve(next);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
